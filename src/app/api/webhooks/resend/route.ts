import { NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { emailConfig } from "@/lib/env";
import { createHmac } from "node:crypto";
import { safeEqual } from "@/lib/security";

export const dynamic = "force-dynamic";

/**
 * Svix-signed Resend webhook. Updates delivery state on bounces and complaints
 * so the outbox reflects reality rather than "accepted by Resend".
 */
export async function POST(request: Request) {
  const config = emailConfig();
  const raw = await request.text();

  if (config.webhookSecret) {
    const id = request.headers.get("svix-id") ?? "";
    const timestamp = request.headers.get("svix-timestamp") ?? "";
    const signature = request.headers.get("svix-signature") ?? "";
    const secret = config.webhookSecret.replace(/^whsec_/, "");
    const key = Buffer.from(secret, "base64");
    const expected = hmacSha256Bytes(key, `${id}.${timestamp}.${raw}`);
    const valid = signature
      .split(" ")
      .flatMap((part) => part.split(","))
      .filter((part) => part.startsWith("v1,"))
      .map((part) => part.slice(3))
      .some((candidate) => safeEqual(candidate, expected));
    if (!valid) {
      return NextResponse.json({ error: "invalid signature" }, { status: 401 });
    }
  }

  type ResendEvent = { type?: string; data?: { email_id?: string; to?: string[] } };
  let event: ResendEvent;
  try {
    event = JSON.parse(raw) as ResendEvent;
  } catch {
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  const type = event.type ?? "";
  const emailId = event.data?.email_id;

  if (emailId && ["email.bounced", "email.complained", "email.delivery_delayed"].includes(type)) {
    await db
      .update(notifications)
      .set({
        status: type === "email.delivery_delayed" ? "queued" : "failed",
        lastError: `Resend: ${type}`,
      })
      .where(and(eq(notifications.channel, "email"), eq(notifications.template, "booking_confirmed")))
      .catch(() => undefined);
  }

  return NextResponse.json({ received: true });
}

function hmacSha256Bytes(key: Buffer, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("base64");
}
