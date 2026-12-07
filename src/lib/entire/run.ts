import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  commandEnv,
  execFileAsync,
  resolveEntireBinary,
} from "@/lib/entire/bin";
import type {
  EntireProgressEvent,
  EntireRankReport,
  EntireRepoOutcome,
} from "@/lib/entire/types";

// Runs `entire judge add` for each repo, then `entire judge rank` over all
// of them. Ported from MLH/entire-judging-app (src/app/api/evaluate). Entire
// ranks submissions against each other, so a run is always the whole set
// of repos opted into one prize category at one event.

const WORKSPACE_ROOT = path.join(os.tmpdir(), "bench-entire-runs");

export function repoKey(ownerRepo: string) {
  return ownerRepo.replace(/\.git$/i, "").toLowerCase();
}

// "gh/Owner/Repo" -> "owner/repo"
function keyFromSubmissionId(submissionId: string) {
  const parts = submissionId.replace(/^gh\//i, "").split("/").filter(Boolean);
  return repoKey(parts.slice(-2).join("/"));
}

type Visibility = {
  status: "public" | "not_public" | "unknown";
  detail: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function checkVisibilityOnce(ownerRepo: string): Promise<Visibility> {
  const headers: Record<string, string> = {
    "User-Agent": "bench-entire-judging",
    Accept: "application/vnd.github+json",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  let apiNote = "";
  try {
    const res = await fetch(`https://api.github.com/repos/${ownerRepo}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 200) {
      const info = (await res.json()) as { private?: boolean };
      // Entire clones anonymously, so a repo our token can see but that is
      // private still can't be judged.
      return info.private === false
        ? { status: "public", detail: "public" }
        : { status: "not_public", detail: "repository is private" };
    }
    apiNote = `GitHub API: HTTP ${res.status}`;
  } catch (error) {
    apiNote = `GitHub API: ${error instanceof Error ? error.message : String(error)}`;
  }
  try {
    const res = await fetch(`https://github.com/${ownerRepo}`, {
      headers: { "User-Agent": "bench-entire-judging" },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 200) return { status: "public", detail: "public" };
    if (res.status === 404 && apiNote.endsWith("404")) {
      return {
        status: "not_public",
        detail: "not found on GitHub; private or deleted",
      };
    }
    return {
      status: "unknown",
      detail: `${apiNote}; github.com: HTTP ${res.status}`,
    };
  } catch (error) {
    return {
      status: "unknown",
      detail: `${apiNote}; github.com: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function checkVisibility(ownerRepo: string): Promise<Visibility> {
  let last: Visibility = { status: "unknown", detail: "not checked" };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    last = await checkVisibilityOnce(ownerRepo);
    if (last.status !== "unknown") return last;
  }
  return last;
}

function lastLines(error: unknown) {
  const e = error as { stderr?: string; killed?: boolean; message?: string };
  if (e.killed) return "timed out";
  return String(e.stderr || e.message || error)
    .trim()
    .split("\n")
    .slice(-3)
    .join(" ");
}

export async function runEntireJudge({
  ownerRepos,
  startedAt,
  onEvent,
}: {
  // "owner/repo", already de-duplicated
  ownerRepos: string[];
  startedAt: string;
  onEvent: (event: EntireProgressEvent) => void;
}): Promise<{
  outcomes: Map<string, EntireRepoOutcome>;
  fairnessNotes: string[];
}> {
  const entireBin = resolveEntireBinary();
  if (!entireBin) {
    throw new Error(
      "Entire is not installed on the server. Install it from the Entire judging dialog first.",
    );
  }

  const outcomes = new Map<string, EntireRepoOutcome>();
  const env = commandEnv();
  env.PATH = `${path.dirname(entireBin)}:${env.PATH || ""}`;

  // 1. Only public repos can be cloned by Entire.
  onEvent({
    type: "phase",
    phase: "github",
    message: `Checking ${ownerRepos.length} repositories on GitHub…`,
  });
  const eligible: string[] = [];
  for (const [i, ownerRepo] of ownerRepos.entries()) {
    const result = await checkVisibility(ownerRepo);
    onEvent({
      type: "progress",
      phase: "github",
      checked: i + 1,
      total: ownerRepos.length,
      message: `${ownerRepo}: ${result.detail}`,
    });
    if (result.status === "not_public") {
      outcomes.set(repoKey(ownerRepo), {
        kind: "excluded",
        reason: `Not publicly accessible on GitHub (${result.detail}).`,
      });
    } else {
      // "unknown" is still attempted: the clone is the final test.
      eligible.push(ownerRepo);
    }
  }

  // Each run gets its own folder: `judge rank <dir>` scores every repo in it.
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const runDir = path.join(WORKSPACE_ROOT, runId);
  const submissionsDir = path.join(runDir, "submissions");
  fs.mkdirSync(submissionsDir, { recursive: true });

  try {
    // 2. Clone + extract each repo's Entire history.
    onEvent({
      type: "phase",
      phase: "adding",
      message: `${eligible.length} eligible, ${ownerRepos.length - eligible.length} skipped. Adding repositories to Entire judge…`,
    });
    let added = 0;
    for (const [i, ownerRepo] of eligible.entries()) {
      const url = `https://github.com/${ownerRepo}`;
      let failure = "";
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          await execFileAsync(
            entireBin,
            [
              "judge",
              "add",
              url,
              "--dir",
              submissionsDir,
              "--entire-binary",
              entireBin,
            ],
            { env, timeout: 300000, maxBuffer: 20 * 1024 * 1024 },
          );
          failure = "";
          break;
        } catch (error) {
          failure = lastLines(error);
          onEvent({
            type: "log",
            phase: "adding",
            message: `Add failed for ${ownerRepo} (attempt ${attempt}/2): ${failure}`,
          });
        }
      }
      onEvent({
        type: "progress",
        phase: "adding",
        checked: i + 1,
        total: eligible.length,
        message: failure ? `Skipped ${ownerRepo}` : `Added ${ownerRepo}`,
      });
      if (failure) {
        outcomes.set(repoKey(ownerRepo), {
          kind: "excluded",
          reason: `Entire judge could not clone it: ${failure}`,
        });
      } else {
        added++;
      }
    }

    if (added === 0) {
      onEvent({
        type: "phase",
        phase: "report",
        message: "No repositories could be added, so there is nothing to rank.",
      });
      return { outcomes, fairnessNotes: [] };
    }

    // 3. Rank everything together.
    onEvent({
      type: "phase",
      phase: "ranking",
      message: `Ranking ${added} repositories with Entire judge…`,
    });
    const stdout = await new Promise<string>((resolve, reject) => {
      let pending = "";
      const child = execFile(
        entireBin,
        ["judge", "rank", submissionsDir, "--started-at", startedAt, "--json"],
        {
          env,
          // Scales with the batch; large events take a while.
          timeout: Math.max(300000, added * 60000),
          maxBuffer: 50 * 1024 * 1024,
        },
        (error, output) => {
          if (pending.trim()) {
            onEvent({ type: "log", phase: "ranking", message: pending.trim() });
          }
          if (error) reject(error);
          else resolve(output);
        },
      );
      child.stderr?.on("data", (chunk: Buffer) => {
        // biome-ignore lint/suspicious/noControlCharactersInRegex: strips ANSI colors
        pending += chunk.toString("utf-8").replace(/\x1b\[[0-9;]*m/g, "");
        const lines = pending.split(/\r?\n/);
        pending = lines.pop() || "";
        for (const line of lines) {
          if (line.trim()) {
            onEvent({ type: "log", phase: "ranking", message: line.trim() });
          }
        }
      });
    });

    fs.writeFileSync(path.join(runDir, "board.json"), stdout, "utf-8");
    const board = JSON.parse(stdout) as EntireRankReport;
    const total = board.submissions?.length ?? 0;
    for (const entry of board.submissions ?? []) {
      outcomes.set(keyFromSubmissionId(entry.submission_id), {
        kind: "ranked",
        rank: entry.rank,
        total,
        composite: entry.composite ?? entry.report?.composite ?? null,
        report: entry.report,
      });
    }
    for (const entry of board.excluded ?? []) {
      outcomes.set(keyFromSubmissionId(entry.submission_id), {
        kind: "excluded",
        reason: entry.reason,
        report: entry.report,
      });
    }
    onEvent({
      type: "phase",
      phase: "report",
      message: `Entire judge ranked ${total} submissions (board saved to ${path.join(runDir, "board.json")}).`,
    });
    return { outcomes, fairnessNotes: board.fairness_notes ?? [] };
  } finally {
    // Clones can be large; keep only board.json.
    fs.rmSync(submissionsDir, { recursive: true, force: true });
  }
}
