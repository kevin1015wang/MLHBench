// Subset of the `entire judge rank --json` report that Bench reads. Mirrors
// src/lib/types.ts in MLH/entire-judging-app.

export type EntireLensResult = {
  lens: string;
  score?: number | null;
  components?: { name: string; score: number }[];
  verdict: string;
  bullets?: string[];
  evidence?: string[];
  supported: boolean;
  warnings?: string[];
};

export type EntireMetrics = {
  timeline_category: string;
  timeline_reason: string;
  sessions: number;
  human_prompts: number;
  turns: number;
  files_touched: number;
  total_commits: number;
  covered_commits: number;
  time_on_task_minutes: number;
  primary_agent?: string;
  [key: string]: unknown;
};

export type EntireRunReport = {
  submission_id: string;
  deterministic?: EntireMetrics;
  grade_process?: number | null;
  grade_solution?: number | null;
  composite?: number | null;
  integrity_flag?: boolean;
  integrity_reason?: string;
  flags?: string[];
  summary?: string;
  lenses?: EntireLensResult[];
  warnings?: string[];
};

export type EntireRankReport = {
  generated_at?: string;
  submissions?: {
    rank: number;
    submission_id: string;
    composite?: number | null;
    report: EntireRunReport;
  }[];
  excluded?: {
    submission_id: string;
    reason: string;
    report?: EntireRunReport;
  }[];
  fairness_notes?: string[];
  warnings?: string[];
};

// What a run produces per repository, keyed by lowercase "owner/repo".
export type EntireRepoOutcome =
  | {
      kind: "ranked";
      rank: number;
      total: number;
      composite: number | null;
      report: EntireRunReport;
    }
  | { kind: "excluded"; reason: string; report?: EntireRunReport };

export type EntireProgressEvent =
  | { type: "phase"; phase: string; message: string }
  | {
      type: "progress";
      phase: string;
      checked: number;
      total: number;
      message: string;
    }
  | { type: "log"; phase: string; message: string };
