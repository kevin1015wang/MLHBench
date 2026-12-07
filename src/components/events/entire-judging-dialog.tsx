"use client";

import { CheckCircle2, Download, Loader2, Play } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { EntireEnvStatus } from "@/lib/entire/bin";
import type { EntireRunSummary } from "@/lib/entire/event-run";
import type { PrizeCategory } from "@/lib/store";

export type EntireCategoryOption = {
  category: PrizeCategory;
  projectCount: number;
};

interface EntireJudgingDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly eventId: string;
  readonly hasStartTime: boolean;
  readonly options: EntireCategoryOption[];
  readonly isAdmin: boolean;
}

type StreamEvent =
  | { type: "phase"; phase: string; message: string }
  | {
      type: "progress";
      phase: string;
      checked: number;
      total: number;
      message: string;
    }
  | { type: "log"; phase: string; message: string }
  | { type: "complete"; summary: EntireRunSummary }
  | { type: "error"; error: string };

const PHASE_LABELS: Record<string, string> = {
  github: "Checking GitHub access",
  adding: "Adding repositories",
  ranking: "Ranking",
  report: "Reading report",
  saving: "Saving results",
};

export function EntireJudgingDialog({
  open,
  onOpenChange,
  eventId,
  hasStartTime,
  options,
  isAdmin,
}: EntireJudgingDialogProps) {
  const [env, setEnv] = useState<EntireEnvStatus | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [categoryId, setCategoryId] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    checked: number;
    total: number;
  } | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [summary, setSummary] = useState<EntireRunSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const loadEnv = useCallback(async () => {
    setEnvLoading(true);
    try {
      const res = await fetch("/api/entire/status", { cache: "no-store" });
      setEnv(res.ok ? await res.json() : null);
    } finally {
      setEnvLoading(false);
    }
  }, []);

  const runningRef = useRef(false);
  runningRef.current = running;

  // Refresh when the dialog opens; keep a run's progress if it was only
  // hidden.
  useEffect(() => {
    if (!open) return;
    void loadEnv();
    if (!runningRef.current) {
      setError(null);
      setSummary(null);
    }
  }, [open, loadEnv]);

  useEffect(() => {
    setCategoryId((current) =>
      options.some((o) => o.category.id === current)
        ? current
        : (options[0]?.category.id ?? ""),
    );
  }, [options]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to the newest log line
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [logs]);

  const appendLog = (message: string) =>
    setLogs((prev) => [...prev.slice(-499), message]);

  const handleInstall = async () => {
    setInstalling(true);
    setError(null);
    setLogs([]);
    appendLog("Installing Entire on the server. This can take a few minutes…");
    try {
      const res = await fetch("/api/entire/setup", { method: "POST" });
      const data = await res.json().catch(() => null);
      for (const line of data?.logs ?? []) appendLog(line);
      if (!res.ok) throw new Error(data?.error || "Install failed");
      appendLog("Entire judge is ready.");
      await loadEnv();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Install failed");
    } finally {
      setInstalling(false);
    }
  };

  const handleRun = async () => {
    if (!categoryId) return;
    setRunning(true);
    setError(null);
    setSummary(null);
    setLogs([]);
    setPhase(null);
    setProgress(null);

    try {
      const res = await fetch(`/api/events/${eventId}/entire-judging`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prize_category_id: categoryId }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "Failed to start Entire judging");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;
      const handle = (event: StreamEvent) => {
        if (event.type === "phase") {
          setPhase(event.phase);
          setProgress(null);
          appendLog(event.message);
        } else if (event.type === "progress") {
          setPhase(event.phase);
          setProgress({ checked: event.checked, total: event.total });
          appendLog(event.message);
        } else if (event.type === "log") {
          appendLog(event.message);
        } else if (event.type === "complete") {
          finished = true;
          setSummary(event.summary);
          toast.success(
            `Entire judging finished: ${event.summary.ranked} ranked, ${event.summary.excluded} not ranked.`,
          );
        } else if (event.type === "error") {
          finished = true;
          setError(event.error);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim()) handle(JSON.parse(line) as StreamEvent);
        }
      }
      if (buffer.trim()) handle(JSON.parse(buffer) as StreamEvent);
      if (!finished) {
        setError(
          "Lost the connection to the server. The run may still be going; results will appear on projects as they're saved.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Entire judging failed");
    } finally {
      setRunning(false);
      setPhase(null);
    }
  };

  const selected = options.find((o) => o.category.id === categoryId);
  const canRun =
    !!env?.ready && !!selected && hasStartTime && !running && !installing;
  const progressPct =
    progress && progress.total > 0
      ? Math.round((progress.checked / progress.total) * 100)
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Entire judging</DialogTitle>
          <DialogDescription>
            Entire ranks every project opted into a prize against each other,
            using the agent session history recorded in each repository. Scores
            are advisory; they inform the judges, they don't replace them.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Environment */}
          <div className="rounded-md border border-border p-3 text-sm">
            {envLoading && !env ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Checking for Entire
                on the server…
              </span>
            ) : env && !env.supported ? (
              <span className="text-destructive">{env.unsupportedReason}</span>
            ) : env?.ready ? (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-green-600" />
                Entire judge is ready
                <span className="text-muted-foreground">
                  ({env.entireVersion || "entire"} · judge {env.judgeVersion})
                </span>
              </span>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  The Entire CLI and judge plugin aren't installed on the
                  server.
                  {!isAdmin && " Ask the Bench admin to install them."}
                </span>
                {isAdmin && (
                  <Button
                    size="sm"
                    onClick={handleInstall}
                    disabled={installing || running}
                  >
                    {installing ? (
                      <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4 mr-1" />
                    )}
                    {installing ? "Installing…" : "Install"}
                  </Button>
                )}
              </div>
            )}
          </div>

          {!hasStartTime && (
            <div className="text-sm text-destructive">
              Set this event's start time (Edit Event) first: Entire uses it to
              separate hackathon work from work done before.
            </div>
          )}

          {/* Category picker */}
          <div className="space-y-2">
            {options.map(({ category, projectCount }) => (
              <label
                key={category.id}
                className="flex items-center gap-3 rounded-md border border-border p-3 cursor-pointer has-checked:border-primary"
              >
                <input
                  type="radio"
                  name="entire-category"
                  value={category.id}
                  checked={categoryId === category.id}
                  onChange={() => setCategoryId(category.id)}
                  disabled={running}
                />
                <span className="flex-1 font-medium">{category.name}</span>
                <span className="text-sm text-muted-foreground">
                  {projectCount} project{projectCount === 1 ? "" : "s"}
                </span>
              </label>
            ))}
          </div>

          {/* Progress */}
          {running && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Loader2 className="w-4 h-4 animate-spin" />
                {(phase && PHASE_LABELS[phase]) || "Starting"}
                {progress && (
                  <span className="text-muted-foreground">
                    {progress.checked}/{progress.total}
                  </span>
                )}
              </div>
              {progressPct !== null && <Progress value={progressPct} />}
            </div>
          )}

          {summary && (
            <div className="rounded-md bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 p-3 text-sm space-y-1">
              <div className="font-medium">
                {summary.ranked} ranked · {summary.excluded} not ranked
                {summary.errored > 0 && ` · ${summary.errored} errored`}
              </div>
              <div className="text-muted-foreground">
                Each project's rank and scores are under its prize tracks.
              </div>
              {summary.fairnessNotes.map((note) => (
                <div key={note} className="text-muted-foreground">
                  {note}
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="bg-destructive/10 border border-destructive/30 text-destructive text-sm p-3 rounded-md whitespace-pre-wrap">
              {error}
            </div>
          )}

          {logs.length > 0 && (
            <div
              ref={logRef}
              className="max-h-48 overflow-y-auto rounded-md bg-muted p-3 font-mono text-xs space-y-0.5"
            >
              {logs.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: append-only log
                <div key={i}>{line}</div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            type="button"
          >
            {running ? "Hide" : "Close"}
          </Button>
          <Button onClick={handleRun} disabled={!canRun} type="button">
            {running ? (
              <Loader2 className="w-4 h-4 mr-1 animate-spin" />
            ) : (
              <Play className="w-4 h-4 mr-1" />
            )}
            {running
              ? "Judging…"
              : summary
                ? "Run again"
                : `Run Entire on ${selected?.projectCount ?? 0} projects`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
