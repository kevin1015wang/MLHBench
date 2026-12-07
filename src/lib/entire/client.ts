import type { EntireRunSummary } from "@/lib/entire/event-run";
import type { EntireProgressEvent } from "@/lib/entire/types";

// Browser side of POST /api/events/[eventId]/entire-judging: reads the
// NDJSON progress stream. Resolves with the run's summary; rejects with the
// server's error. If the connection drops the run keeps going server-side,
// and results still reach projects over Realtime.

export type EntireStreamEvent =
  | EntireProgressEvent
  | { type: "complete"; summary: EntireRunSummary }
  | { type: "error"; error: string };

export class EntireConnectionLostError extends Error {
  constructor() {
    super(
      "Lost the connection to the server. The run may still be going; results will appear on projects as they're saved.",
    );
  }
}

export async function streamEntireJudging(
  eventId: string,
  prizeCategoryId: string,
  onEvent: (event: EntireProgressEvent) => void = () => {},
): Promise<EntireRunSummary> {
  const res = await fetch(`/api/events/${eventId}/entire-judging`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prize_category_id: prizeCategoryId }),
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || "Failed to start Entire judging");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let summary: EntireRunSummary | null = null;
  let failure: string | null = null;

  const handle = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as EntireStreamEvent;
    if (event.type === "complete") summary = event.summary;
    else if (event.type === "error") failure = event.error;
    else onEvent(event);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) handle(line);
  }
  handle(buffer);

  if (failure) throw new Error(failure);
  if (!summary) throw new EntireConnectionLostError();
  return summary;
}
