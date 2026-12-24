import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { db, hasDatabase } from "@/db";

export const dynamic = "force-dynamic";

/** Drizzle wraps driver errors; walk the cause chain so the real reason shows. */
function describe(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current && parts.length < 4) {
    if (current instanceof Error) {
      const code = (current as Error & { code?: string }).code;
      parts.push(code ? `${code}: ${current.message}` : current.message);
      current = (current as Error & { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(" <- ").slice(0, 300) || "unknown";
}

/**
 * Connection diagnostics for `?probe=1`. Each attempt opens a short-lived
 * client with a different TLS posture so a deployment can tell a credential
 * problem from a certificate one. Never returns the connection string.
 */
async function probe(hosts: string[]): Promise<{ label: string; ok: boolean; ms: number; error?: string }[]> {
  const url = process.env.DATABASE_URL ?? "";
  const parsed = url ? new URL(url.replace(/^postgres(ql)?:\/\//, "http://")) : null;

  const targets: { label: string; connectionString: string; ssl: { rejectUnauthorized: boolean } }[] = [];
  for (const host of hosts) {
    if (!parsed) break;
    const [hostname, port] = host.split(":");
    const clone = new URL(parsed.toString());
    clone.hostname = hostname;
    if (port) clone.port = port;
    const connectionString = clone.toString().replace(/^http:\/\//, "postgresql://");
    targets.push({
      label: `${host} (as configured)`,
      connectionString,
      ssl: { rejectUnauthorized: false },
    });
  }
  if (parsed) {
    targets.push({ label: "DATABASE_URL as configured", connectionString: url, ssl: { rejectUnauthorized: false } });
    targets.push({ label: "DATABASE_URL without ssl verify", connectionString: `${url}${url.includes("?") ? "&" : "?"}sslmode=no-verify`, ssl: { rejectUnauthorized: false } });
  }

  const results: { label: string; ok: boolean; ms: number; error?: string }[] = [];
  for (const target of targets) {
    const startedAt = Date.now();
    const client = new Client({
      connectionString: target.connectionString,
      ssl: target.ssl,
      connectionTimeoutMillis: 8_000,
      application_name: "nobty-probe",
    });
    try {
      await client.connect();
      await client.query("select 1");
      results.push({ label: target.label, ok: true, ms: Date.now() - startedAt });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = error instanceof Error ? error.message : String(error);
      results.push({ label: target.label, ok: false, ms: Date.now() - startedAt, error: code ? `${code}: ${message}` : message });
    } finally {
      await client.end().catch(() => {});
    }
  }
  return results;
}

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
      detail = describe(error);
    }
  } else {
    detail = "DATABASE_URL is not set";
  }

  const ok = database === "up";

  // Ops convenience: ?html=1 renders the same facts as a page, so the check is
  // readable from a browser or a monitoring tool that only accepts HTML.
  const params = new URL(request.url).searchParams;
  if (params.get("probe") === "1") {
    const hosts = (params.get("hosts") ?? "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean);
    const attempts = await probe(hosts);
    return NextResponse.json({ attempts }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }

  if (params.get("html") === "1") {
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
