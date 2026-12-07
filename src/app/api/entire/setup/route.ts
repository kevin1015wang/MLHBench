import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/require-role";
import { getSession } from "@/lib/auth/session";
import { installEntire } from "@/lib/entire/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Installs the Entire CLI and judge plugin on the server. Admin-only: it
// downloads and installs software into the server user's home directory.
export async function POST() {
  const session = await getSession();
  const adminError = requireAdmin(session);
  if (adminError) return adminError;

  const result = await installEntire();
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, logs: result.logs },
      { status: 500 },
    );
  }
  return NextResponse.json(result);
}
