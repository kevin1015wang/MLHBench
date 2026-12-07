import type { Json } from "@/database.types";
import { entireUnsupportedReason, resolveEntireBinary } from "@/lib/entire/bin";
import { repoKey, runEntireJudge } from "@/lib/entire/run";
import type {
  EntireProgressEvent,
  EntireRepoOutcome,
} from "@/lib/entire/types";
import { getGithubUrls, parseGithubRepo } from "@/lib/github/utils";
import type { PrizeReviewResult } from "@/lib/review/prize-results";
import { createAdminClient } from "@/lib/supabase/admin";

// Judges one Entire-enabled prize category for one event: every project
// opted into the category is ranked together by the Entire judge, and each
// project's prize_results[slug] is filled in with its rank and scores.

const LENS_LABELS: Record<string, string> = {
  authenticity: "Authenticity",
  prompting_skill: "Prompting skill",
  effort_consistency: "Effort consistency",
  cli_awareness: "CLI awareness",
  integrity: "Integrity",
  idea_plan_execution: "Idea / plan / execution",
  agent_leverage: "Agent leverage",
};

// One run per (event, category) at a time on this server.
const activeRuns = new Set<string>();

export function isEntireRunActive(eventId: string, slug: string) {
  return activeRuns.has(`${eventId}:${slug}`);
}

const fmt = (n: number | null | undefined) =>
  typeof n === "number" ? n.toFixed(2) : "–";

// `alone` = the repo was scored by itself (a single project's Re-run), so
// its rank means nothing; only the batch run ranks projects.
// Entire's own exclusion reasons are terse ("insufficient brain to
// assess"); spell out what they mean for a judge and what the team can do.
// Exclusions Bench makes itself (private repo, failed clone) are already
// plain and have no report.
export function explainExclusion(
  outcome: Extract<EntireRepoOutcome, { kind: "excluded" }>,
) {
  const m = outcome.report?.deterministic;
  if (!m) return outcome.reason;
  const commits = `${m.total_commits} commit${m.total_commits === 1 ? "" : "s"}`;
  const detail = `\n\n_Entire: ${outcome.reason}${m.timeline_reason ? ` (${m.timeline_reason})` : ""}._`;
  switch (m.timeline_category) {
    case "insufficient_brain":
      return `Entire found no recorded AI-agent sessions in this repo (${commits}, 0 sessions), so there was nothing to judge. The team most likely used Entire but never pushed its session history to GitHub: it lives in \`refs/entire/checkpoints/…\` refs, which a normal \`git push\` doesn't send. Once they push it, re-run.${detail}`;
    case "no_session_history":
      return `None of this repo's ${commits} are linked to a recorded Entire agent session, so Entire can't see how the project was built. The team needs to work with Entire enabled and push its session history.${detail}`;
    case "predates_event":
      return `Work in this repo started before the event's start time, so Entire can't separate hackathon work from earlier work. If the event start time in Bench is wrong, fix it in Edit Event and re-run.${detail}`;
    default:
      return outcome.reason;
  }
}

export function outcomeToPrizeResult(
  outcome: EntireRepoOutcome,
  { alone = false }: { alone?: boolean } = {},
): PrizeReviewResult {
  const judgedAt = new Date().toISOString();
  if (outcome.kind === "excluded") {
    return {
      status: "invalid",
      source: "entire",
      message: `**Not ranked by Entire.** ${explainExclusion(outcome)}`,
      entire: {
        rank: null,
        total: null,
        composite: null,
        grade_process: null,
        grade_solution: null,
        integrity_flag: Boolean(outcome.report?.integrity_flag),
        lenses: {},
        judged_at: judgedAt,
      },
    };
  }

  const { report } = outcome;
  const lenses: Record<string, number | null> = {};
  for (const lens of report.lenses ?? [])
    lenses[lens.lens] = lens.score ?? null;

  const lines = [
    alone
      ? `**Scored by Entire on its own** · combined score ${fmt(outcome.composite)}\n\nNot ranked yet: run "Entire judging" on the event page to rank it against the other projects.`
      : `**Entire rank #${outcome.rank} of ${outcome.total}** · combined score ${fmt(outcome.composite)}`,
    "",
    `Process (grade A) ${fmt(report.grade_process)} · Solution (grade B) ${fmt(report.grade_solution)}`,
  ];
  const lensLine = (report.lenses ?? [])
    .filter((l) => typeof l.score === "number")
    .map((l) => `${LENS_LABELS[l.lens] ?? l.lens} ${fmt(l.score)}`)
    .join(" · ");
  if (lensLine) lines.push("", lensLine);
  const m = report.deterministic;
  if (m) {
    lines.push(
      "",
      `${m.sessions} agent sessions · ${m.turns} turns · ${Math.round(m.time_on_task_minutes)} min on task · ${m.covered_commits}/${m.total_commits} commits covered${m.primary_agent ? ` · mostly ${m.primary_agent}` : ""}`,
    );
  }
  if (report.integrity_flag) {
    lines.push(
      "",
      `⚠️ **Integrity red flag:** ${report.integrity_reason || "see the Entire report"}`,
    );
  }
  if (report.summary) lines.push("", report.summary);

  return {
    status: "valid",
    source: "entire",
    message: lines.join("\n"),
    entire: {
      rank: alone ? null : outcome.rank,
      total: alone ? null : outcome.total,
      composite: outcome.composite,
      grade_process: report.grade_process ?? null,
      grade_solution: report.grade_solution ?? null,
      integrity_flag: Boolean(report.integrity_flag),
      lenses,
      judged_at: judgedAt,
    },
  };
}

// Re-reads before writing so a concurrent per-project review's other prize
// slugs aren't clobbered.
async function writePrizeResult(
  projectId: string,
  slug: string,
  result: PrizeReviewResult,
) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("projects")
    .select("prize_results")
    .eq("id", projectId)
    .maybeSingle();
  if (error || !data) {
    console.error("Entire: failed to load project", { projectId, error });
    return;
  }
  const existing =
    data.prize_results &&
    typeof data.prize_results === "object" &&
    !Array.isArray(data.prize_results)
      ? (data.prize_results as Record<string, Json>)
      : {};
  const { error: updateError } = await supabase
    .from("projects")
    .update({
      prize_results: { ...existing, [slug]: result as unknown as Json },
    })
    .eq("id", projectId);
  if (updateError) {
    console.error("Entire: failed to save prize result", {
      projectId,
      updateError,
    });
  }
}

// Scores one project's repo with Entire on its own, for a single project's
// Re-run. Returns a prize result per Entire slug; never throws.
export async function judgeProjectWithEntire({
  projectId,
  githubUrl,
  startsAt,
  slugs,
  onEvent,
}: {
  projectId: string;
  githubUrl: string | null;
  startsAt: string | null;
  slugs: string[];
  onEvent?: (event: EntireProgressEvent) => void;
}): Promise<Record<string, PrizeReviewResult>> {
  const forAll = (result: PrizeReviewResult) =>
    Object.fromEntries(slugs.map((slug) => [slug, result]));
  const notRun = (message: string) =>
    forAll({ status: "unprocessed", source: "entire", message });

  const unsupported = entireUnsupportedReason();
  if (unsupported) return notRun(unsupported);
  if (!resolveEntireBinary()) {
    return notRun(
      'Entire isn\'t installed on the server yet. The admin can install it from "Entire judging" on the event page.',
    );
  }
  if (!startsAt) {
    return notRun(
      "Set the event's start time first: Entire uses it to tell hackathon work from earlier work.",
    );
  }
  const url = getGithubUrls(githubUrl)[0];
  const parsed = url ? parseGithubRepo(url) : null;
  if (!parsed) {
    return forAll({
      status: "invalid",
      source: "entire",
      message:
        "**Not ranked by Entire.** The project has no GitHub repository link.",
    });
  }

  const key = `project:${projectId}`;
  if (activeRuns.has(key)) {
    return forAll({
      status: "processing",
      source: "entire",
      message: "Entire judge is already running for this project…",
    });
  }
  activeRuns.add(key);
  try {
    const ownerRepo = `${parsed.owner}/${parsed.repo}`;
    const { outcomes } = await runEntireJudge({
      ownerRepos: [ownerRepo],
      startedAt: new Date(startsAt).toISOString(),
      onEvent: onEvent ?? (() => {}),
    });
    const outcome = outcomes.get(repoKey(ownerRepo));
    if (!outcome) {
      return forAll({
        status: "errored",
        source: "entire",
        message: `Entire judge returned no result for ${ownerRepo}.`,
      });
    }
    return forAll(outcomeToPrizeResult(outcome, { alone: true }));
  } catch (error) {
    return forAll({
      status: "errored",
      source: "entire",
      message: `Entire judging failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    activeRuns.delete(key);
  }
}

export type EntireRunSummary = {
  projects: number;
  ranked: number;
  excluded: number;
  errored: number;
  fairnessNotes: string[];
};

export class EntireRunError extends Error {}

export async function runEntireJudgingForEvent({
  eventId,
  slug,
  onEvent,
}: {
  eventId: string;
  slug: string;
  onEvent: (event: EntireProgressEvent) => void;
}): Promise<EntireRunSummary> {
  const supabase = createAdminClient();

  const { data: event, error: eventError } = await supabase
    .from("events")
    .select("id, starts_at")
    .eq("id", eventId)
    .maybeSingle();
  if (eventError || !event) throw new EntireRunError("Event not found.");
  if (!event.starts_at) {
    throw new EntireRunError(
      "Set the event's start time first: Entire uses it to tell work done during the hackathon from work done before.",
    );
  }

  const { data: projects, error: projectsError } = await supabase
    .from("projects")
    .select("id, github_url")
    .eq("event_id", eventId)
    .contains("standardized_opt_in_prizes", [slug]);
  if (projectsError) throw new EntireRunError("Failed to load projects.");
  if (!projects || projects.length === 0) {
    throw new EntireRunError(
      "No projects in this event opted into this prize.",
    );
  }

  const key = `${eventId}:${slug}`;
  if (activeRuns.has(key)) {
    throw new EntireRunError(
      "Entire judging is already running for this prize at this event.",
    );
  }
  activeRuns.add(key);

  try {
    // Several projects can point at the same repo; judge it once.
    const projectRepo = new Map<string, string | null>();
    const ownerRepos = new Map<string, string>();
    for (const project of projects) {
      const url = getGithubUrls(project.github_url)[0];
      const parsed = url ? parseGithubRepo(url) : null;
      const ownerRepo = parsed ? `${parsed.owner}/${parsed.repo}` : null;
      projectRepo.set(project.id, ownerRepo);
      if (ownerRepo) ownerRepos.set(repoKey(ownerRepo), ownerRepo);
    }

    await Promise.all(
      projects.map((p) =>
        writePrizeResult(p.id, slug, {
          status: "processing",
          source: "entire",
          message: "Entire judge is running…",
        }),
      ),
    );

    let outcomes: Map<string, EntireRepoOutcome>;
    let fairnessNotes: string[] = [];
    try {
      ({ outcomes, fairnessNotes } = await runEntireJudge({
        ownerRepos: Array.from(ownerRepos.values()),
        startedAt: new Date(event.starts_at).toISOString(),
        onEvent,
      }));
    } catch (error) {
      const message = `Entire judging failed: ${error instanceof Error ? error.message : String(error)}`;
      await Promise.all(
        projects.map((p) =>
          writePrizeResult(p.id, slug, {
            status: "errored",
            source: "entire",
            message,
          }),
        ),
      );
      throw error;
    }

    const summary: EntireRunSummary = {
      projects: projects.length,
      ranked: 0,
      excluded: 0,
      errored: 0,
      fairnessNotes,
    };
    onEvent({
      type: "phase",
      phase: "saving",
      message: `Saving results to ${projects.length} projects…`,
    });
    await Promise.all(
      projects.map(async (p) => {
        const ownerRepo = projectRepo.get(p.id);
        let result: PrizeReviewResult;
        if (!ownerRepo) {
          result = {
            status: "invalid",
            source: "entire",
            message:
              "**Not ranked by Entire.** The project has no GitHub repository link.",
          };
          summary.excluded++;
        } else {
          const outcome = outcomes.get(repoKey(ownerRepo));
          if (!outcome) {
            result = {
              status: "errored",
              source: "entire",
              message: `Entire judge returned no result for ${ownerRepo}.`,
            };
            summary.errored++;
          } else {
            result = outcomeToPrizeResult(outcome);
            if (outcome.kind === "ranked") summary.ranked++;
            else summary.excluded++;
          }
        }
        await writePrizeResult(p.id, slug, result);
      }),
    );
    return summary;
  } finally {
    activeRuns.delete(key);
  }
}
