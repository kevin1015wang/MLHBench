import { setProjectStatus } from "@/lib/review/status";
import type { ReviewContext } from "@/lib/review/types";

export type PrizeReviewResult = {
  status: "valid" | "invalid" | "processing" | "errored" | "unprocessed";
  message: string;
  // Set on results written by the Entire judge (src/lib/entire/), so the
  // per-project review pipeline leaves them alone when it re-runs.
  source?: "entire";
  entire?: {
    rank: number | null;
    total: number | null;
    composite: number | null;
    grade_process: number | null;
    grade_solution: number | null;
    integrity_flag: boolean;
    lenses: Record<string, number | null>;
    judged_at: string;
  };
};

export async function persistPrizeResultsBatch(
  context: ReviewContext,
  updates: Record<string, PrizeReviewResult>,
) {
  // Merge into the row as it is now, not as it was when this review
  // started: the event-wide Entire run (src/lib/entire/event-run.ts) writes
  // other slugs of the same prize_results while reviews are in flight.
  const { data: fresh, error: readError } = await context.supabase
    .from("projects")
    .select("prize_results")
    .eq("id", context.project.id)
    .maybeSingle();
  if (readError) {
    console.error("Failed to read prize results before merging", readError);
  }
  const existing = (fresh?.prize_results ??
    context.project.prize_results ??
    {}) as Record<string, PrizeReviewResult>;

  const updatedPrizeResults = {
    ...existing,
    ...updates,
  };

  const { error } = await context.supabase
    .from("projects")
    .update({ prize_results: updatedPrizeResults })
    .eq("id", context.project.id);

  if (error) {
    console.error("Failed to persist prize review results batch", {
      updates,
      error,
    });
    await setProjectStatus(
      context.supabase,
      context.project.id,
      "errored",
      `Failed to persist prize results batch`,
    );
    return false;
  }

  context.project.prize_results = updatedPrizeResults;
  return true;
}

export function createPendingPrizeResults(prizeSlugs: string[]) {
  return prizeSlugs.reduce<Record<string, PrizeReviewResult>>(
    (acc, prizeSlug) => {
      acc[prizeSlug] = { status: "unprocessed", message: "Pending review." };
      return acc;
    },
    {},
  );
}

export async function markPrizeProcessing(
  context: ReviewContext,
  prizeSlugs: string[],
) {
  if (prizeSlugs.length === 0) return true;

  const updates = prizeSlugs.reduce<Record<string, PrizeReviewResult>>(
    (acc, prizeSlug) => {
      acc[prizeSlug] = {
        status: "processing",
        message: `Reviewing...`,
      };
      return acc;
    },
    {},
  );

  return persistPrizeResultsBatch(context, updates);
}
