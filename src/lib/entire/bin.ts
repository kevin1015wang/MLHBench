import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// Locating and invoking the Entire CLI on the machine Bench's server runs
// on. Ported from MLH/entire-judging-app (src/lib/entire-bin.ts).

export const execFileAsync = promisify(execFile);

export function entireSearchPath(): string {
  const home = os.homedir();
  const extra = [
    path.join(home, ".local", "bin"),
    path.join(home, ".local", "go", "bin"),
    path.join(home, "go", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  return [...extra, process.env.PATH || ""].filter(Boolean).join(":");
}

export function commandEnv(
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return { ...base, PATH: entireSearchPath() };
}

export function resolveEntireBinary(): string | null {
  const home = os.homedir();
  const candidates = [
    process.env.ENTIRE_BINARY,
    path.join(home, ".local", "bin", "entire"),
    "/opt/homebrew/bin/entire",
    "/usr/local/bin/entire",
  ].filter((bin): bin is string => Boolean(bin));
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

export function pluginBinary(name: string): string {
  return path.join(
    os.homedir(),
    ".local",
    "share",
    "entire",
    "plugins",
    "bin",
    name,
  );
}

// Serverless hosts (Vercel) can't install or run the CLI: it needs a
// persistent home directory, git, and minutes of runtime per batch.
export function entireUnsupportedReason(): string | null {
  if (process.env.VERCEL) {
    return "Entire judging runs the Entire CLI on the server, which isn't possible on Vercel. Run Bench locally (pnpm dev) to judge Entire categories.";
  }
  if (process.platform !== "darwin" && process.platform !== "linux") {
    return "Entire judging supports macOS and Linux servers.";
  }
  return null;
}

export type EntireEnvStatus = {
  supported: boolean;
  unsupportedReason: string | null;
  ready: boolean;
  entireBinary: string | null;
  entireVersion: string;
  judgeVersion: string;
  hasBrain: boolean;
  hasGraph: boolean;
};

export async function getEntireEnvStatus(): Promise<EntireEnvStatus> {
  const unsupportedReason = entireUnsupportedReason();
  const entireBin = unsupportedReason ? null : resolveEntireBinary();
  const env = commandEnv();

  let entireVersion = "";
  let judgeVersion = "";
  if (entireBin) {
    try {
      const { stdout } = await execFileAsync(entireBin, ["version"], {
        env,
        timeout: 4000,
      });
      entireVersion = stdout.trim().split("\n")[0] || "installed";
    } catch {
      // not installed correctly; reported as not ready
    }
    try {
      const { stdout } = await execFileAsync(entireBin, ["judge", "version"], {
        env,
        timeout: 4000,
      });
      judgeVersion = stdout.trim();
    } catch {
      // judge plugin missing
    }
  }

  return {
    supported: !unsupportedReason,
    unsupportedReason,
    ready: Boolean(entireBin && judgeVersion),
    entireBinary: entireBin,
    entireVersion,
    judgeVersion,
    hasBrain: fs.existsSync(pluginBinary("entire-brain")),
    hasGraph: fs.existsSync(pluginBinary("entire-graph")),
  };
}
