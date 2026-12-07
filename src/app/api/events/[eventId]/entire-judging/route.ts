import { NextResponse } from "next/server";
import {
  getEventOwnership,
  getPrizeCategoriesForOwner,
  requireEventManager,
} from "@/lib/auth/event-access";
import { getSession } from "@/lib/auth/session";
import { entireUnsupportedReason } from "@/lib/entire/bin";
import {
  EntireRunError,
  runEntireJudgingForEvent,
} from "@/lib/entire/event-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel Hobby caps this at 300. Entire can't run on Vercel anyway (see
// entireUnsupportedReason); locally the run isn't bound by it.
export const maxDuration = 300;

// Runs the Entire judge over every project in the event opted into an
// Entire-enabled prize category. Streams NDJSON progress events; results
// land in projects.prize_results (and reach other judges over Realtime).
// The run keeps going if the browser disconnects.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const session = await getSession();
  const { eventId } = await params;
  const managerError = await requireEventManager(session, eventId);
  if (managerError) return managerError;

  const unsupported = entireUnsupportedReason();
  if (unsupported) {
    return NextResponse.json({ error: unsupported }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  const categoryId = body?.prize_category_id;
  if (typeof categoryId !== "string" || !categoryId) {
    return NextResponse.json(
      { error: "prize_category_id is required" },
      { status: 400 },
    );
  }

  const event = await getEventOwnership(eventId);
  if (!event) {
    return NextResponse.json({ error: "Event not found" }, { status: 404 });
  }
  const categories = await getPrizeCategoriesForOwner(event.owner_user_id);
  const category = categories.find((c) => c.id === categoryId);
  if (!category) {
    return NextResponse.json(
      { error: "Prize category not found" },
      { status: 404 },
    );
  }
  if (!category.entire_judging) {
    return NextResponse.json(
      { error: `${category.name} isn't set to be judged with Entire.` },
      { status: 400 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (event: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // client went away; keep judging anyway
        }
      };
      void (async () => {
        try {
          const summary = await runEntireJudgingForEvent({
            eventId,
            slug: category.slug,
            onEvent: send,
          });
          send({ type: "complete", summary });
        } catch (error) {
          if (!(error instanceof EntireRunError)) {
            console.error("Entire judging failed", error);
          }
          send({
            type: "error",
            error: error instanceof Error ? error.message : String(error),
          });
        } finally {
          if (open) {
            open = false;
            controller.close();
          }
        }
      })();
    },
    cancel() {
      // Browser closed the dialog/tab; the run continues server-side.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
