import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getEntireEnvStatus } from "@/lib/entire/bin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Whether the Entire CLI + judge plugin are installed where Bench's server
// runs.
export async function GET() {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await getEntireEnvStatus());
}
