import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  let database: "up" | "down" | "unconfigured" = "unconfigured";
  let detail: string | null = null;

  if (hasDatabase()) {
    try {
      await db.execute(sql`select 1`);
      database = "up";
    } catch (error) {
      database = "down";
      detail = error instanceof Error ? error.message.slice(0, 200) : "unknown";
    }
  } else {
    detail = "DATABASE_URL is not set";
  }

  const ok = database === "up";
  return NextResponse.json(
    {
      ok,
      service: "nobty",
      database,
      detail,
      latencyMs: Date.now() - startedAt,
      time: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
