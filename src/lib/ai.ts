import "server-only";
import { aiConfig } from "./env";
import type { Locale } from "./i18n";

type ProviderSpec = { baseUrl: string; model: string };

const PROVIDERS: Record<string, ProviderSpec> = {
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
  cerebras: { baseUrl: "https://api.cerebras.ai/v1", model: "llama-3.3-70b" },
  mistral: { baseUrl: "https://api.mistral.ai/v1", model: "mistral-small-latest" },
  ollama: { baseUrl: "http://localhost:11434/v1", model: "llama3.1" },
  custom: { baseUrl: "http://localhost:8000/v1", model: "default" },
};

export type AssistantContext = {
  businessName: string;
  currency: string;
  locale: Locale;
  stats: {
    revenueMonth: number;
    bookingsMonth: number;
    completed: number;
    cancelled: number;
    noShow: number;
    newCustomers: number;
    waitingNow: number;
    topServices: { name: string; count: number; revenue: number }[];
    topStaff: { name: string; count: number }[];
    byDay: { day: string; count: number }[];
  };
};

export type AssistantAnswer = {
  answer: string;
  provider: string;
  usedFallback: boolean;
};

function systemPrompt(ctx: AssistantContext): string {
  return [
    "You are NOBTY's business assistant for a salon/barbershop owner in Egypt.",
    "Answer using ONLY the numbers supplied. Be concrete, short (max 130 words), and actionable.",
    "Never invent numbers. If the data does not answer the question, say what is missing.",
    `Reply in ${ctx.locale === "ar" ? "Arabic (Egyptian, modern standard is fine)" : "English"}.`,
    "Prices are in the business currency; do not convert.",
  ].join(" ");
}

function contextBlock(ctx: AssistantContext): string {
  const s = ctx.stats;
  return JSON.stringify({
    business: ctx.businessName,
    currency: ctx.currency,
    month_to_date: {
      revenue: s.revenueMonth,
      bookings: s.bookingsMonth,
      completed: s.completed,
      cancelled: s.cancelled,
      no_show: s.noShow,
      new_customers: s.newCustomers,
      completion_rate: s.bookingsMonth ? Math.round((s.completed / s.bookingsMonth) * 100) : 0,
    },
    queue_waiting_now: s.waitingNow,
    top_services: s.topServices,
    top_staff: s.topStaff,
    bookings_by_day: s.byDay,
  });
}

/** Deterministic answer used when no AI key is configured (or providers fail). */
export function ruleBasedAnswer(question: string, ctx: AssistantContext): string {
  const s = ctx.stats;
  const money = (value: number) => `${Math.round(value).toLocaleString("en-US")} ${ctx.currency}`;
  const completion = s.bookingsMonth ? Math.round((s.completed / s.bookingsMonth) * 100) : 0;
  const lower = question.toLowerCase();
  const asksStaff = /staff|team|employee|فريق|موظف/.test(lower);
  const asksService = /service|popular|top|خدمة/.test(lower);
  const asksQueue = /queue|wait|طابور|انتظار/.test(lower);

  const parts: string[] = [];
  if (asksQueue) {
    parts.push(
      ctx.locale === "ar"
        ? `يوجد الآن ${s.waitingNow} عميلًا في الانتظار.`
        : `${s.waitingNow} customer(s) are waiting right now.`,
    );
  } else if (asksStaff && s.topStaff.length > 0) {
    const leader = s.topStaff[0];
    parts.push(
      ctx.locale === "ar"
        ? `الأكثر حجزًا هذا الشهر: ${leader.name} (${leader.count} موعدًا).`
        : `Busiest this month: ${leader.name} (${leader.count} bookings).`,
    );
  } else if (asksService && s.topServices.length > 0) {
    const leader = s.topServices[0];
    parts.push(
      ctx.locale === "ar"
        ? `أكثر خدمة طلبًا: ${leader.name} (${leader.count} مرة، ${money(leader.revenue)}).`
        : `Top service: ${leader.name} (${leader.count} bookings, ${money(leader.revenue)}).`,
    );
  }

  if (ctx.locale === "ar") {
    parts.push(
      `هذا الشهر: ${s.bookingsMonth} حجزًا بإيراد ${money(s.revenueMonth)}، ونسبة إتمام ${completion}%، و${
        s.newCustomers
      } عميلًا جديدًا.`,
      s.cancelled + s.noShow > 0
        ? `${s.cancelled} إلغاء و${s.noShow} عدم حضور — رسالة تذكير قبل ٢٤ ساعة تقلّل ذلك عادةً.`
        : "لا إلغاءات ملحوظة هذا الشهر.",
      "ملاحظة: هذا ملخص حسابي آلي؛ أضف مفتاح AI للحصول على تحليل لغوي كامل.",
    );
  } else {
    parts.push(
      `This month: ${s.bookingsMonth} bookings, ${money(s.revenueMonth)} revenue, ${completion}% completion, ${
        s.newCustomers
      } new customers.`,
      s.cancelled + s.noShow > 0
        ? `${s.cancelled} cancelled and ${s.noShow} no-shows — a 24-hour reminder usually reduces both.`
        : "No notable cancellations this month.",
      "Note: this is a deterministic summary. Add an AI key for a conversational analysis.",
    );
  }
  return parts.join(" ");
}

async function callOpenAiCompatible(
  baseUrl: string,
  apiKey: string,
  model: string,
  system: string,
  question: string,
  context: string,
  maxTokens: number,
): Promise<string> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.3,
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Business data (JSON):\n${context}\n\nQuestion: ${question}` },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`AI provider ${response.status}`);
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Empty AI response");
  return text;
}

async function callGemini(
  apiKey: string,
  model: string,
  system: string,
  question: string,
  context: string,
  maxTokens: number,
): Promise<string> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: `Business data (JSON):\n${context}\n\nQuestion: ${question}` }] }],
        generationConfig: { maxOutputTokens: maxTokens, temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(20_000),
    },
  );
  if (!response.ok) throw new Error(`Gemini ${response.status}`);
  const data = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) throw new Error("Empty Gemini response");
  return text;
}

function resolveProvider(
  provider: string | undefined,
  model: string | undefined,
  baseUrl: string | undefined,
): { key: string; baseUrl: string; model: string } | null {
  const key = provider ?? "openai";
  const spec = PROVIDERS[key];
  const resolvedBase = baseUrl ?? spec?.baseUrl;
  const resolvedModel = model ?? spec?.model;
  if (!resolvedBase || !resolvedModel) return null;
  return { key, baseUrl: resolvedBase, model: resolvedModel };
}

export async function askAssistant(question: string, ctx: AssistantContext): Promise<AssistantAnswer> {
  const config = aiConfig();
  const system = systemPrompt(ctx);
  const context = contextBlock(ctx);
  const clean = question.trim().slice(0, 800);
  if (!clean) return { answer: ruleBasedAnswer("summary", ctx), provider: "rule-engine", usedFallback: true };

  const primary = resolveProvider(config.provider, config.model, config.baseUrl);
  const fallback = resolveProvider(
    config.fallbackProvider,
    config.fallbackModel,
    config.fallbackBaseUrl,
  );

  const attempts: { provider: string; key: string; baseUrl: string; model: string }[] = [];
  if (primary && config.apiKey) {
    attempts.push({ provider: primary.key, key: config.apiKey, baseUrl: primary.baseUrl, model: primary.model });
  }
  if (fallback && config.fallbackApiKey) {
    attempts.push({
      provider: fallback.key,
      key: config.fallbackApiKey,
      baseUrl: fallback.baseUrl,
      model: fallback.model,
    });
  }

  for (const attempt of attempts) {
    try {
      const text =
        attempt.provider === "gemini"
          ? await callGemini(attempt.key, attempt.model, system, clean, context, config.maxTokens)
          : await callOpenAiCompatible(
              attempt.baseUrl,
              attempt.key,
              attempt.model,
              system,
              clean,
              context,
              config.maxTokens,
            );
      return { answer: text, provider: attempt.provider, usedFallback: false };
    } catch (error) {
      console.error(
        `[ai] ${attempt.provider} failed:`,
        error instanceof Error ? error.message : "unknown",
      );
    }
  }

  return { answer: ruleBasedAnswer(clean, ctx), provider: "rule-engine", usedFallback: true };
}
