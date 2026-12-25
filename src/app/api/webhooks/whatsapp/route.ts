import { NextResponse } from "next/server";
import { whatsappConfig } from "@/lib/env";
import { hmacSha256, safeEqual } from "@/lib/security";

export const dynamic = "force-dynamic";

/** Meta webhook verification handshake. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  const config = whatsappConfig();

  if (mode === "subscribe" && token && config.verifyToken && safeEqual(token, config.verifyToken)) {
    return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ error: "forbidden" }, { status: 403 });
}

/**
 * Meta delivery events. The signature is over the raw body, so read it as text
 * before parsing. We always answer 200 once the payload is authentic — Meta
 * retries aggressively on non-2xx.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  const config = whatsappConfig();
  const signatureHeader = request.headers.get("x-hub-signature-256") ?? "";

  if (config.appSecret) {
    const expected = `sha256=${hmacSha256(config.appSecret, raw)}`;
    if (!safeEqual(signatureHeader, expected)) {
      return NextResponse.json({ error: "invalid signature" }, { status: 401 });
    }
  }

  try {
    const payload = JSON.parse(raw) as {
      entry?: { changes?: { value?: { statuses?: { id?: string; status?: string }[] } }[] }[];
    };
    const statuses = payload.entry?.flatMap((entry) =>
      (entry.changes ?? []).flatMap((change) => change.value?.statuses ?? []),
    );
    if (statuses && statuses.length > 0) {
      console.info("[whatsapp] delivery statuses:", statuses.map((s) => s.status).join(","));
    }
  } catch {
    // ignore malformed payloads after signature validation
  }

  return NextResponse.json({ received: true });
}
