import { gunzipSync } from "node:zlib";
import type { Octokit } from "@octokit/rest";

import { createGithubClient } from "@/lib/github/client";
import type { GithubRepoInfo } from "@/lib/review/types";

const COMMON_EXCLUDE_PATTERNS = [
  "node_modules/",
  ".git",
  "venv/",
  ".venv/",
  "vendor/",
  ".next/",
  ".vercel/",
  ".idea/",
  ".vscode/",
  "out/",
  "dist/",
  "build/",
  "target/",
  "coverage/",
  "__pycache__/",
  ".cache",
  ".DS_Store",
  ".env",
  "*.log",
  "*.tmp",
  "*.swp",
  "*.bak",
  "*.exe",
  "*.dll",
  "*.so",
  "*.dylib",
  "*.jar",
  "*.war",
  "*.zip",
  "*.tar",
  "*.tar.gz",
  "*.tgz",
  "*.deb",
  "*.rpm",
];

type Commit = {
  commit: {
    author?: {
      date?: string;
    };
    committer?: {
      date?: string;
    };
  };
};

import { parseGithubRepo as parseGithubRepoUtil } from "@/lib/github/utils";

export function parseGithubRepo(url: string): GithubRepoInfo | null {
  return parseGithubRepoUtil(url);
}

export async function isRepoAccessible(github: Octokit, repo: GithubRepoInfo) {
  try {
    await github.repos.get({
      owner: repo.owner,
      repo: repo.repo,
    });
    return { ok: true as const };
  } catch (error) {
    const status = getGithubStatus(error);
    if (status === 404 || status === 403) {
      return {
        ok: false as const,
        message: "GitHub repository not found or is not public.",
      };
    }

    return {
      ok: false as const,
      message: `Failed to reach GitHub repository${status ? ` (status ${status})` : ""}.`,
    };
  }
}

export async function fetchCommitDates(github: Octokit, repo: GithubRepoInfo) {
  try {
    const latestResponse = await github.request(
      "GET /repos/{owner}/{repo}/commits",
      {
        owner: repo.owner,
        repo: repo.repo,
        per_page: 1,
      },
    );

    const latestCommit = (latestResponse.data as Commit[])?.[0];
    const latestTimestamp =
      latestCommit?.commit?.author?.date ??
      latestCommit?.commit?.committer?.date;

    if (!latestTimestamp) {
      return {
        ok: false as const,
        message: "Unable to read latest commit timestamp.",
      };
    }

    const lastPage = extractLastPage(latestResponse.headers.link);
    let earliestTimestamp = latestTimestamp;

    if (lastPage && lastPage > 1) {
      const earliestResponse = await github.request(
        "GET /repos/{owner}/{repo}/commits",
        {
          owner: repo.owner,
          repo: repo.repo,
          per_page: 1,
          page: lastPage,
        },
      );

      const earliestCommit = (earliestResponse.data as Commit[])?.[0];
      earliestTimestamp =
        earliestCommit?.commit?.author?.date ??
        earliestCommit?.commit?.committer?.date ??
        earliestTimestamp;
    }

    return {
      ok: true as const,
      firstCommitAt: earliestTimestamp,
      lastCommitAt: latestTimestamp,
    };
  } catch (error) {
    console.error("Failed to fetch commit dates", error);
    return {
      ok: false as const,
      message: "Unexpected error while fetching commit dates.",
    };
  }
}

export function createGithub() {
  return createGithubClient();
}

function extractLastPage(linkHeader: string | undefined) {
  if (!linkHeader) return null;
  const match = linkHeader.match(/&page=(\d+)>; rel="last"/);
  return match ? Number.parseInt(match[1], 10) : null;
}

function getGithubStatus(error: unknown) {
  if (typeof error === "object" && error && "status" in error) {
    return Number((error as { status?: number }).status);
  }
  return null;
}

// Gemini Flash (used by the code-review and prize-category agents) has a
// 1,048,576 token context window. gitingest can return repos large enough to
// exceed that on their own, before accounting for the rest of the prompt, so
// cap repo content to a conservative character budget. Assumes ~3 chars per
// token for source code, which undercounts the real ratio (commonly ~4), so
// this stays comfortably under the limit even if the estimate runs a bit off.
const CHARS_PER_TOKEN_ESTIMATE = 3;
const MAX_REPO_CONTENT_TOKENS = 900_000;
const MAX_REPO_CONTENT_CHARS =
  MAX_REPO_CONTENT_TOKENS * CHARS_PER_TOKEN_ESTIMATE;

function truncateRepoContent(content: string): {
  content: string;
  truncated: boolean;
} {
  if (content.length <= MAX_REPO_CONTENT_CHARS) {
    return { content, truncated: false };
  }

  const omittedChars = content.length - MAX_REPO_CONTENT_CHARS;
  const truncated = `${content.slice(0, MAX_REPO_CONTENT_CHARS)}\n\n[... truncated ${omittedChars.toLocaleString()} characters to fit the model's context window ...]`;
  return { content: truncated, truncated: true };
}

// gitingest clones the whole repo before filtering, so repos carrying large
// media (demo videos, images) can make it hang for minutes. Give it a bounded
// window, then fall back to building the pack from GitHub's tarball.
const GITINGEST_TIMEOUT_MS = 90_000;
const MAX_FILE_BYTES = 50 * 1024; // matches gitingest's max_file_size: "50" (KB)

async function getRepoContentViaGitingest(repo: GithubRepoInfo) {
  try {
    const response = await fetch("https://gitingest.com/api/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        input_text: `https://github.com/${repo.owner}/${repo.repo}`,
        token: "",
        max_file_size: "50",
        pattern_type: "exclude",
        pattern: COMMON_EXCLUDE_PATTERNS.join("\n"),
      }),
      signal: AbortSignal.timeout(GITINGEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      console.error(
        `gitingest failed for ${repo.owner}/${repo.repo}. Status: ${response.status}`,
      );
      return null;
    }

    const data = (await response.json()) as {
      repo_url: string;
      tree: string;
      content: string;
    };
    if (!data.content) return null;

    console.debug(
      `Fetched repository content via gitingest for ${repo.owner}/${repo.repo}. ${data.tree}`,
    );
    return `# GitHub Repo: ${data.repo_url}\n\n## ${data.tree}\n${data.content}`;
  } catch (error) {
    console.error(
      `gitingest failed for ${repo.owner}/${repo.repo}, falling back to the GitHub tarball`,
      error,
    );
    return null;
  }
}

function isExcludedPath(path: string) {
  const segments = path.split("/");
  const name = segments[segments.length - 1];
  return COMMON_EXCLUDE_PATTERNS.some((pattern) => {
    if (pattern.endsWith("/")) {
      return segments.slice(0, -1).includes(pattern.slice(0, -1));
    }
    if (pattern.startsWith("*")) return name.endsWith(pattern.slice(1));
    return segments.includes(pattern);
  });
}

function readTarString(block: Buffer, start: number, length: number) {
  const raw = block.subarray(start, start + length);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? raw.length : end).toString("utf8");
}

// Minimal ustar/pax reader: enough for GitHub's codeload tarballs.
function* readTarFiles(tar: Buffer): Generator<{ path: string; data: Buffer }> {
  let offset = 0;
  let longName: string | null = null;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const size = Number.parseInt(readTarString(header, 124, 12).trim(), 8) || 0;
    const type = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "x") {
      const match = data.toString("utf8").match(/\d+ path=([^\n]*)\n/);
      if (match) longName = match[1];
      continue;
    }
    if (type === "L") {
      longName = readTarString(data, 0, data.length);
      continue;
    }
    if (type === "g") continue;

    const prefix = readTarString(header, 345, 155);
    const name = readTarString(header, 0, 100);
    const path = longName ?? (prefix ? `${prefix}/${name}` : name);
    longName = null;
    if (type === "0" || type === "\0") yield { path, data };
  }
}

async function getRepoContentViaTarball(github: Octokit, repo: GithubRepoInfo) {
  try {
    const response = await github.rest.repos.downloadTarballArchive({
      owner: repo.owner,
      repo: repo.repo,
      ref: "HEAD",
    });
    const tar = gunzipSync(Buffer.from(response.data as ArrayBuffer));

    const paths: string[] = [];
    const sections: string[] = [];
    for (const file of readTarFiles(tar)) {
      // Strip GitHub's "<owner>-<repo>-<sha>/" top-level folder.
      const path = file.path.split("/").slice(1).join("/");
      if (!path || isExcludedPath(path)) continue;
      if (file.data.length > MAX_FILE_BYTES) continue;
      // Skip binaries (images, fonts, media) the model can't read.
      if (file.data.subarray(0, 8000).includes(0)) continue;
      paths.push(path);
      sections.push(
        `================================================\nFILE: ${path}\n================================================\n${file.data.toString("utf8")}\n`,
      );
    }
    if (sections.length === 0) return null;

    console.debug(
      `Fetched repository content via GitHub tarball for ${repo.owner}/${repo.repo} (${paths.length} files).`,
    );
    return `# GitHub Repo: https://github.com/${repo.owner}/${repo.repo}\n\n## Directory structure:\n${paths.join("\n")}\n\n${sections.join("\n")}`;
  } catch (error) {
    console.error(
      `Failed to fetch the GitHub tarball for ${repo.owner}/${repo.repo}`,
      error,
    );
    return null;
  }
}

export async function getRepoContent(
  github: Octokit,
  repo: GithubRepoInfo,
): Promise<{ content: string; truncated: boolean }> {
  const content =
    (await getRepoContentViaGitingest(repo)) ??
    (await getRepoContentViaTarball(github, repo));
  return content
    ? truncateRepoContent(content)
    : { content: "", truncated: false };
}
