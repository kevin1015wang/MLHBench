import type { Tables } from "@/database.types";
import { createClient } from "@/lib/supabase/client";

// Type aliases for cleaner code
type Event = Tables<"events">;
type Project = Tables<"projects">;
type PrizeCategory = Tables<"prize_categories">;
type ProjectRanking = Tables<"project_rankings">;
type ProjectJudge = Tables<"project_judges">;
type IgnoredPrizeSlug = Tables<"ignored_prize_slugs">;

export async function getEvents(): Promise<Event[]> {
  try {
    const response = await fetch("/api/events");

    if (!response.ok) {
      throw new Error(`Failed to fetch events: ${response.status}`);
    }

    const json = await response.json();
    return json.events || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch events:", error);
    throw error;
  }
}

export async function getProjects(eventId?: string): Promise<Project[]> {
  const supabase = createClient();

  try {
    let query = supabase.from("projects").select("*");

    if (eventId) {
      query = query.eq("event_id", eventId);
    }

    const { data, error } = await query.order("created_at", {
      ascending: false,
    });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch projects:", error);
    throw error;
  }
}

export async function getPrizeCategories(): Promise<PrizeCategory[]> {
  const supabase = createClient();

  try {
    const { data, error } = await supabase
      .from("prize_categories")
      .select("*")
      .order("name", { ascending: true });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch prize categories:", error);
    return [];
  }
}

export async function getProjectRankings(
  eventId?: string,
): Promise<ProjectRanking[]> {
  const supabase = createClient();

  try {
    let query = supabase.from("project_rankings").select("*");

    if (eventId) {
      query = query.eq("event_id", eventId);
    }

    const { data, error } = await query.order("rank", { ascending: true });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch project rankings:", error);
    return [];
  }
}

export async function getProjectJudges(
  eventId?: string,
): Promise<ProjectJudge[]> {
  const supabase = createClient();

  try {
    let query = supabase.from("project_judges").select("*");

    if (eventId) {
      query = query.eq("event_id", eventId);
    }

    const { data, error } = await query.order("created_at", {
      ascending: true,
    });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch project judges:", error);
    return [];
  }
}

export async function getIgnoredPrizeSlugs(): Promise<IgnoredPrizeSlug[]> {
  const supabase = createClient();

  try {
    const { data, error } = await supabase
      .from("ignored_prize_slugs")
      .select("*")
      .order("created_at", { ascending: true });

    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error("[DataService] Failed to fetch ignored prize slugs:", error);
    return [];
  }
}

export async function recomputePrizeTracks(): Promise<{
  updated: number;
  failed: number;
}> {
  const response = await fetch("/api/projects/recompute-prize-tracks", {
    method: "POST",
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const message =
      (errorBody && (errorBody.error as string)) ||
      "Failed to recompute prize tracks";
    throw new Error(message);
  }

  return response.json();
}

export async function remapEventPrizeColumn(
  eventId: string,
  column: string,
): Promise<{ updated: number; failed: number }> {
  const response = await fetch(`/api/events/${eventId}/prize-column`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ column }),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const message =
      (errorBody && (errorBody.error as string)) ||
      "Failed to remap prize column";
    throw new Error(message);
  }

  return response.json();
}

// Run All also ranks every Entire-judged prize category for the event.
export type BatchRunOptions = { entireBatch?: boolean };

// skipEntire: leave Entire-judged prizes to the event-wide ranked run
// instead of scoring this repo with Entire on its own.
export async function startProjectReview(
  projectId: string,
  { skipEntire = false }: { skipEntire?: boolean } = {},
) {
  const response = await fetch("/api/projects/start-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project_id: projectId, skip_entire: skipEntire }),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const message =
      (errorBody && (errorBody.error as string)) ||
      "Failed to start project review";
    throw new Error(message);
  }

  return response.json();
}
