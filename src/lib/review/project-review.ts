import type { OpenRouterProvider } from "@openrouter/ai-sdk-provider";
import { getPrizeCategoriesForOwner } from "@/lib/auth/event-access";
import { judgeProjectWithEntire } from "@/lib/entire/event-run";
import { validateGithubRepoAgent } from "@/lib/review/agents/1-validate-github-repo";
import { hackingTimelineAgent } from "@/lib/review/agents/2-hacking-timeline";
import { codeReviewAgent } from "@/lib/review/agents/3-code-review";
import { prizeCategoryReviewAgent } from "@/lib/review/agents/4-prize-category-review";
import { createGithub } from "@/lib/review/github";
import { persistPrizeResultsBatch } from "@/lib/review/prize-results";
import {
  createSupabase,
  markProcessing,
  setProjectStatus,
} from "@/lib/review/status";
import type { ProjectWithEvent, ReviewContext } from "@/lib/review/types";

export async function startProjectReview(
  project: ProjectWithEvent,
  openrouter: OpenRouterProvider,
  // Batch runs leave Entire prizes to the event-wide ranked run.
  { skipEntire = false }: { skipEntire?: boolean } = {},
) {
  const supabase = await createSupabase();
  const github = createGithub();

  const { ok: processingMarked, prizeResults } = await markProcessing(
    supabase,
    project.id,
  );
  if (!processingMarked) return;

  console.debug(
    `Starting review for project ID ${project.id}, checking GitHub repo ${
      project.github_url ?? "N/A"
    }.`,
  );
  const context: ReviewContext = { supabase, github, project, openrouter };

  // Keep in-memory context in sync after reset.
  context.project.description_accuracy_level = null;
  context.project.description_accuracy_message = null;
  context.project.technical_complexity = null;
  context.project.technical_complexity_message = null;
  context.project.tech_stack = [];
  context.project.prize_results = prizeResults;
  context.project.repo_content_truncated = false;
  context.project.commits_outside_window = false;
  context.project.commits_outside_window_message = null;

  const { ok: validateGitHubRepoOk, data: repoInfo } =
    await validateGithubRepoAgent(context);
  if (!validateGitHubRepoOk) {
    return;
  }

  // Add repoInfo to context for downstream agents, this includes repoContent fetched from repom
  context.repoInfo = repoInfo;

  const { ok: hackingTimelineOk } = await hackingTimelineAgent(context);
  if (!hackingTimelineOk) {
    return;
  }

  const { ok: codeReviewOk } = await codeReviewAgent(context);
  if (!codeReviewOk) {
    return;
  }

  await setProjectStatus(
    supabase,
    context.project.id,
    "processing:prize_category_review",
    null,
  );

  const optedInSlugs = project.standardized_opt_in_prizes || [];

  // Entire-judged categories are scored per event in one batch by the
  // Entire judge, not by the per-project prize agent.
  let entireSlugs = new Set<string>();
  try {
    const categories = await getPrizeCategoriesForOwner(
      project.event?.owner_user_id ?? null,
    );
    entireSlugs = new Set(
      categories.filter((c) => c.entire_judging).map((c) => c.slug),
    );
  } catch (error) {
    // The prize agent reports category-loading failures itself.
    console.error("Failed to load prize categories for Entire check", error);
  }
  const prizeSlugs = optedInSlugs.filter((slug) => !entireSlugs.has(slug));

  const entireOptedIn = skipEntire
    ? []
    : optedInSlugs.filter((slug) => entireSlugs.has(slug));
  if (entireOptedIn.length > 0) {
    await persistPrizeResultsBatch(
      context,
      Object.fromEntries(
        entireOptedIn.map((slug) => [
          slug,
          {
            status: "processing" as const,
            source: "entire" as const,
            message: "Waiting for the AI prize review, then Entire judge runs…",
          },
        ]),
      ),
    );
  }

  if (prizeSlugs.length > 0) {
    console.debug(
      `Starting prize category review for prizes: ${prizeSlugs.join(", ")}`,
    );

    await setProjectStatus(
      supabase,
      context.project.id,
      "processing:prize_category_review",
      `Processing prizes: ${prizeSlugs.join(", ")}`,
    );

    await prizeCategoryReviewAgent(context, prizeSlugs);
  }

  // Entire scores this repo on its own (the event-wide batch ranks it).
  // Runs after the AI prize agent so their prize_results writes don't race.
  if (entireOptedIn.length > 0) {
    await setProjectStatus(
      supabase,
      context.project.id,
      "processing:prize_category_review",
      "Running Entire judge…",
    );
    await persistPrizeResultsBatch(
      context,
      Object.fromEntries(
        entireOptedIn.map((slug) => [
          slug,
          {
            status: "processing" as const,
            source: "entire" as const,
            message: "Entire judge is running…",
          },
        ]),
      ),
    );
    const entireResults = await judgeProjectWithEntire({
      projectId: project.id,
      githubUrl: project.github_url,
      startsAt: project.event?.starts_at ?? null,
      slugs: entireOptedIn,
    });
    await persistPrizeResultsBatch(context, entireResults);
  }

  console.debug(
    `All review agents for Project ID ${project.id} has completed.`,
  );
  await setProjectStatus(supabase, project.id, "processed", null);
}
