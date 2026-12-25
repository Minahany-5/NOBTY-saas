import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { env } from "@/lib/env";
import { createSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Preview-only convenience: enabled solely when SEED_DEMO_DATA=true. */
export async function GET() {
  if (env("SEED_DEMO_DATA") !== "true" || process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = 'demo@nobty.local'`)
    .limit(1);
  if (!user) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await createSession(user.id);
  redirect("/dashboard");
}
