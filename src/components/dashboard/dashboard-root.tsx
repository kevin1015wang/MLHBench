"use client";

import Image from "next/image";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { AddProjectDialog } from "@/components/projects/add-project-dialog";
import { CSVImportDialog } from "@/components/projects/csv-import-dialog";
import { ProjectDetailPane } from "@/components/projects/project-detail-pane";
import { useDashboardData } from "@/hooks/use-dashboard-data";
import {
  type PresenceUser,
  useEventPresence,
} from "@/hooks/use-event-presence";
import { useRealtimeSubscription } from "@/hooks/use-realtime-subscription";
import { useSession } from "@/hooks/use-session";
import { type BatchRunOptions, startProjectReview } from "@/lib/data-service";
import { sendReviewTriggeredWebhook } from "@/lib/discord";
import { streamEntireJudging } from "@/lib/entire/client";
import { canManageEvent } from "@/lib/event-permissions";
import type { Project } from "@/lib/store";
import { useStore } from "@/lib/store";

interface DashboardContextValue {
  activeEventId: string | null;
  selectedProject: Project | null;
  selectedEventName?: string;
  presenceUsers: PresenceUser[];
  handleProjectClick: (project: Project) => void;
  handleRunAnalysis: (projectId: string) => Promise<void>;
  handleBatchRun: (
    projectIds: string[],
    options?: BatchRunOptions,
  ) => Promise<void>;
  handleImportClick: () => void;
  handleAddProjectClick: () => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function useDashboard() {
  const ctx = useContext(DashboardContext);
  if (!ctx) {
    throw new Error("useDashboard must be used within DashboardRoot");
  }
  return ctx;
}

interface DashboardRootProps {
  readonly children: React.ReactNode;
}

// DashboardRoot now behaves like a layout wrapper around all /events routes.
function DashboardContent({ children }: DashboardRootProps) {
  const router = useRouter();
  const params = useParams<{
    eventId?: string | string[];
    projectId?: string | string[];
  }>();
  const {
    events,
    projects,
    setSelectedEventId,
    setProcessingProjects,
    setShowProcessingModal,
    addNotification,
    setCurrentUser,
  } = useStore();
  const { user } = useSession();

  // recordProjectJudge (store) needs to know who is judging.
  useEffect(() => {
    setCurrentUser(user);
  }, [user, setCurrentUser]);

  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isAddProjectDialogOpen, setIsAddProjectDialogOpen] = useState(false);
  // Allow us to optimistically clear the event when navigating back to /events
  const [overrideEventId, setOverrideEventId] = useState<string | null>();

  // Enable Realtime Subscription
  // useRealtimeSubscription(); // Moving this call inside, or keeping it?
  // Wait, useRealtimeSubscription needs to be updated first or we should call it here?
  // The plan said "Update useRealtimeSubscription", but it's used here.
  // Ideally, useDashboardData handles fetching, but useRealtimeSubscription handles updates.
  // Let's keep useRealtimeSubscription call here for now, but we will modify it next.
  useRealtimeSubscription();

  const routeEventId = useMemo(() => {
    if (!params?.eventId) return null;
    return Array.isArray(params.eventId) ? params.eventId[0] : params.eventId;
  }, [params]);

  const routeProjectId = useMemo(() => {
    if (!params?.projectId) return null;
    return Array.isArray(params.projectId)
      ? params.projectId[0]
      : params.projectId;
  }, [params]);

  const activeEventId = routeEventId ?? overrideEventId ?? null;

  const presenceUsers = useEventPresence(
    activeEventId,
    selectedProject?.id ?? null,
  );

  const { isLoading } = useDashboardData(activeEventId);

  // Sync the selected event in the store with the incoming route param
  useEffect(() => {
    setSelectedEventId(routeEventId ?? null);
    // Clear any optimistic override once the route param is authoritative
    setOverrideEventId(undefined);
  }, [routeEventId, setSelectedEventId]);

  // Preselect project from permalink
  useEffect(() => {
    if (!routeProjectId) {
      setSelectedProject(null);
      return;
    }
    const match = projects.find((p) => p.id === routeProjectId);
    if (match) {
      setSelectedProject(match);
      setSelectedEventId(match.event_id);
      // Track recently viewed
      const { addRecentlyViewedProject } = useStore.getState();
      addRecentlyViewedProject(match.id);
    }
  }, [routeProjectId, projects, setSelectedEventId]);

  const queueProcessingProjects = (projectIds: string[]) => {
    const current = new Set(useStore.getState().processingProjects);
    projectIds.forEach((id) => {
      current.add(id);
    });
    setProcessingProjects(Array.from(current));
  };

  const dequeueProcessingProject = (projectId: string) => {
    const { processingProjects } = useStore.getState();
    if (!processingProjects.includes(projectId)) return;
    setProcessingProjects(processingProjects.filter((id) => id !== projectId));
  };

  const handleRunAnalysis = async (projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;

    const eventName =
      events.find((e) => e.id === (project.event_id || activeEventId))?.name ??
      null;

    void sendReviewTriggeredWebhook({
      userEmail: user?.email,
      eventName,
      projectCount: 1,
    });

    setShowProcessingModal(false);
    setProcessingProjects(
      useStore.getState().processingProjects.filter((id) => id !== projectId),
    );

    try {
      await startProjectReview(projectId);
      toast.success(`Started review for ${project.project_title}`);
      addNotification({
        message: `Started review for ${project.project_title}`,
        type: "info",
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to start review";
      dequeueProcessingProject(projectId);
      toast.error(`Could not start review: ${message}`);
      addNotification({
        message: `Failed to start review for ${project.project_title}`,
        type: "error",
      });
    }
  };

  // Ranks every Entire-judged prize category opted into at this event, one
  // category at a time. Runs in the background; results reach projects over
  // Realtime. Only event managers can start it, and only where Bench's
  // server can run the Entire CLI.
  const runEntireBatches = async (eventId: string) => {
    const event = events.find((e) => e.id === eventId);
    if (!event || !canManageEvent(user, event)) return;

    const { prizeCategories, projects: allProjects } = useStore.getState();
    const eventProjects = allProjects.filter((p) => p.event_id === eventId);
    const categories = prizeCategories.filter(
      (c) =>
        c.entire_judging &&
        eventProjects.some((p) =>
          (p.standardized_opt_in_prizes ?? []).includes(c.slug),
        ),
    );
    if (categories.length === 0) return;

    const status = await fetch("/api/entire/status", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    if (!status?.supported) return; // e.g. on Vercel: Entire prizes stay as they are
    if (!status.ready) {
      const message =
        "Entire isn't installed on the server, so Entire prizes weren't judged. Install it from Run All Projects → Entire judging.";
      toast.warning(message);
      addNotification({ message, type: "info" });
      return;
    }

    for (const category of categories) {
      const startMessage = `Ranking ${category.name} with Entire…`;
      toast.info(startMessage);
      addNotification({ message: startMessage, type: "info" });
      try {
        const summary = await streamEntireJudging(eventId, category.id);
        const message = `Entire ranked ${category.name}: ${summary.ranked} ranked, ${summary.excluded} not ranked.`;
        toast.success(message);
        addNotification({ message, type: "info" });
      } catch (error) {
        const message = `Entire judging for ${category.name} failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`;
        toast.error(message);
        addNotification({ message, type: "error" });
      }
    }
  };

  const handleBatchRun = async (
    projectIds: string[],
    options: BatchRunOptions = {},
  ) => {
    if (projectIds.length === 0) return;
    // Scoring each repo with Entire on its own only makes sense for a single
    // project's Re-run; batches leave Entire prizes to the ranked run.
    const skipEntire = projectIds.length > 1 || !!options.entireBatch;

    setShowProcessingModal(true);
    queueProcessingProjects(projectIds);

    const projectNames = projectIds.map(
      (id) => projects.find((p) => p.id === id)?.project_title || "Unknown",
    );

    const startMessage =
      projectIds.length === 1
        ? `Starting review for ${projectNames[0]}`
        : `Starting review for ${projectIds.length} projects`;

    const fallbackEventId =
      projects.find((p) => p.id === projectIds[0])?.event_id ?? null;
    const eventName =
      events.find((e) => e.id === activeEventId)?.name ??
      events.find((e) => e.id === fallbackEventId)?.name ??
      null;

    void sendReviewTriggeredWebhook({
      userEmail: user?.email,
      eventName,
      projectCount: projectIds.length,
    });

    toast.info(startMessage);
    addNotification({ message: startMessage, type: "info" });

    // A batch-wide failure (e.g. the event has no OpenRouter key) fails
    // every project the same way -- toast it once, not once per project.
    const toastedErrors = new Set<string>();

    const results = await Promise.all(
      projectIds.map(async (projectId) => {
        const projectName =
          projects.find((p) => p.id === projectId)?.project_title || "Project";
        try {
          await startProjectReview(projectId, { skipEntire });
          return { projectId, ok: true, projectName };
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Failed to start review";
          dequeueProcessingProject(projectId);
          if (!toastedErrors.has(message)) {
            toastedErrors.add(message);
            toast.error(
              projectIds.length === 1
                ? `Failed to start review for ${projectName}: ${message}`
                : `Failed to start reviews: ${message}`,
            );
          }
          addNotification({
            message: `Failed to start review for ${projectName}`,
            type: "error",
          });
          return { projectId, ok: false, projectName };
        }
      }),
    );

    const successCount = results.filter((res) => res.ok).length;
    // Nothing actually started, so there's nothing for the processing modal
    // to track -- leaving it "shown" would keep the table blurred and the
    // toolbar disabled with no modal to dismiss.
    if (successCount === 0) setShowProcessingModal(false);
    if (successCount > 0) {
      const successMessage =
        successCount === 1
          ? `Started review for ${
              results.find((res) => res.ok)?.projectName || "project"
            }`
          : `Started review for ${successCount} projects`;
      toast.success(successMessage);
      addNotification({ message: successMessage, type: "info" });
    }

    // The ranked Entire run reads the repos, not the AI review's output, so
    // it runs alongside the reviews rather than waiting for them.
    const entireEventId = activeEventId ?? fallbackEventId;
    if (options.entireBatch && entireEventId) {
      void runEntireBatches(entireEventId);
    }
  };

  const searchParams = useSearchParams();

  const handleGoToEvents = () => {
    setSelectedProject(null);
    setOverrideEventId(null);
    const queryString = searchParams?.toString();
    router.push(`/events${queryString ? `?${queryString}` : ""}`);
  };

  const handleProjectClick = (project: Project) => {
    setSelectedProject(project);
    const eventId = project.event_id || activeEventId;
    if (eventId) {
      const queryString = searchParams?.toString();
      router.push(
        `/events/${eventId}/projects/${project.id}${
          queryString ? `?${queryString}` : ""
        }`,
      );
    }
    // Track recently viewed
    const { addRecentlyViewedProject } = useStore.getState();
    addRecentlyViewedProject(project.id);
  };

  const handleImportClick = () => {
    if (!activeEventId) {
      toast.error("Please select an event first");
      return;
    }
    setIsImportDialogOpen(true);
  };

  const handleImport = (insertedCount: number) => {
    toast.success(`Imported ${insertedCount} project(s)`);
    // Assuming Realtime subscription updates the store, or we might want to force a re-fetch.
    // For now, let's assume Realtime handles it as per useRealtimeSubscription.
  };

  const handleAddProjectClick = () => {
    if (!activeEventId) {
      toast.error("Please select an event first");
      return;
    }
    setIsAddProjectDialogOpen(true);
  };

  const handleProjectAdded = () => {
    toast.success("Project added");
    // Realtime subscription picks up the new row, same as CSV import.
  };

  const selectedEvent = events.find((e) => e.id === activeEventId);
  const selectedEventName = selectedEvent?.name;

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center flex flex-col items-center">
          <div className="mx-auto mb-4">
            <Image
              src="/logo.svg"
              width={48}
              height={48}
              alt="Bench Logo"
              className="w-12 h-12 animate-spin mr-2"
            />
          </div>
          <p className="text-muted-foreground">Loading Bench...</p>
        </div>
      </div>
    );
  }

  return (
    <DashboardContext.Provider
      value={{
        activeEventId,
        selectedProject,
        selectedEventName,
        presenceUsers,
        handleProjectClick,
        handleRunAnalysis,
        handleBatchRun,
        handleImportClick,
        handleAddProjectClick,
      }}
    >
      <AppShell
        selectedEvent={selectedEvent}
        selectedProject={selectedProject}
        presenceUsers={presenceUsers}
      >
        {children}
      </AppShell>

      <ProjectDetailPane
        project={selectedProject}
        presenceUsers={presenceUsers}
        open={!!selectedProject}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedProject(null);
            if (activeEventId) {
              const queryString = searchParams?.toString();
              router.push(
                `/events/${activeEventId}${
                  queryString ? `?${queryString}` : ""
                }`,
              );
            } else {
              handleGoToEvents();
            }
          }
        }}
        onRerun={() => selectedProject && handleRunAnalysis(selectedProject.id)}
      />

      {activeEventId && (
        <CSVImportDialog
          open={isImportDialogOpen}
          onOpenChange={setIsImportDialogOpen}
          onImport={handleImport}
          eventId={activeEventId}
          hasExistingProjects={projects.some(
            (p) => p.event_id === activeEventId,
          )}
        />
      )}

      {activeEventId && (
        <AddProjectDialog
          open={isAddProjectDialogOpen}
          onOpenChange={setIsAddProjectDialogOpen}
          eventId={activeEventId}
          onCreated={handleProjectAdded}
        />
      )}
    </DashboardContext.Provider>
  );
}

export function DashboardRoot({ children }: DashboardRootProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-center flex flex-col items-center">
            <div className="mx-auto mb-4">
              <Image
                src="/logo.svg"
                width={48}
                height={48}
                alt="Bench Logo"
                className="w-12 h-12 animate-spin mr-2"
              />
            </div>
            <p className="text-muted-foreground">Loading Bench...</p>
          </div>
        </div>
      }
    >
      <DashboardContent>{children}</DashboardContent>
    </Suspense>
  );
}
