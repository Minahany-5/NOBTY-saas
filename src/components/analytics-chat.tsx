"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import type { Locale } from "@/lib/i18n";

export function AnalyticsChat({ locale }: { locale: Locale }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestions =
    locale === "ar"
      ? ["كيف كان أداؤنا هذا الشهر؟", "ما أكثر خدمة مطلوبة؟", "من أنشط موظف؟"]
      : ["How did we do this month?", "Which service is most popular?", "Who is my busiest barber?"];

  async function ask(value: string) {
    if (!value.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: value }),
      });
      if (!response.ok) throw new Error("failed");
      const data = (await response.json()) as { answer: string; provider: string; usedFallback: boolean };
      setAnswer(data.answer);
      setProvider(data.provider);
      setFallback(data.usedFallback);
    } catch {
      setError(locale === "ar" ? "تعذّر الحصول على إجابة الآن." : "Could not get an answer right now.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            className="badge"
            onClick={() => {
              setQuestion(suggestion);
              void ask(suggestion);
            }}
          >
            {suggestion}
          </button>
        ))}
      </div>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <textarea
          className="textarea min-h-11"
          rows={2}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={
            locale === "ar" ? "اسأل عن أرقامك…" : "Ask about your numbers…"
          }
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()}>
          {loading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {locale === "ar" ? "اسأل" : "Ask"}
        </button>
      </form>

      {error ? <div className="alert alert-error">{error}</div> : null}

      {answer ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{answer}</p>
          <p className="mt-2 text-[11px] muted">
            {fallback
              ? locale === "ar"
                ? "ملخص حسابي (بدون مزود ذكاء اصطناعي)"
                : "Deterministic summary (no AI provider configured)"
              : `${locale === "ar" ? "المزود" : "Provider"}: ${provider}`}
          </p>
        </div>
      ) : null}
    </div>
  );
}
