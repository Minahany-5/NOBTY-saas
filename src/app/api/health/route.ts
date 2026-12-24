import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db, hasDatabase } from "@/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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

  // Ops convenience: ?html=1 renders the same facts as a page, so the check is
  // readable from a browser or a monitoring tool that only accepts HTML.
  if (new URL(request.url).searchParams.get("html") === "1") {
    const escape = (value: string) =>
      value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char);
    const body = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>NOBTY status</title>
<style>body{font:16px ui-sans-serif,system-ui;margin:3rem auto;max-width:34rem;padding:0 1rem;line-height:1.6}
b{display:inline-block;padding:.1rem .5rem;border-radius:.4rem;background:#e6f4f1;color:#0f766e}
.down b{background:#fde8e8;color:#b42318}</style>
<h1>NOBTY status</h1>
<p class="${ok ? "up" : "down"}">Database: <b>${escape(database)}</b></p>
<p>Latency: ${Date.now() - startedAt} ms</p>
<p>Checked at: ${new Date().toISOString()}</p>
${detail ? `<p>Detail: <code>${escape(detail)}</code></p>` : ""}`;
    return new NextResponse(body, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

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
