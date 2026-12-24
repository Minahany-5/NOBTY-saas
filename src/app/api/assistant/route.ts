import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/tenant";
import { monthStats } from "@/lib/metrics";
import { askAssistant } from "@/lib/ai";
import { rateLimit } from "@/lib/rate-limit";
import { resolveLocale } from "@/lib/locale";
import { aiConfig } from "@/lib/env";
import { trackEvent } from "@/lib/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limit = rateLimit(`assistant:${ctx.user.id}`, Math.min(aiConfig().dailyLimit, 200), 24 * 60 * 60);
  if (!limit.ok) {
    return NextResponse.json({ error: "rate", retryAfterSeconds: limit.retryAfterSeconds }, { status: 429 });
  }

  let question = "";
  try {
    const body = (await request.json()) as { question?: unknown };
    question = typeof body.question === "string" ? body.question.slice(0, 800) : "";
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  if (!question.trim()) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const stats = await monthStats(ctx.business);

  const answer = await askAssistant(question, {
    businessName: ctx.business.name,
    currency: ctx.business.currency,
    locale,
    stats,
  });

  await trackEvent({
    businessId: ctx.business.id,
    name: "assistant_query",
    props: { provider: answer.provider, fallback: answer.usedFallback },
  });

  return NextResponse.json(answer, { headers: { "Cache-Control": "no-store" } });
}
