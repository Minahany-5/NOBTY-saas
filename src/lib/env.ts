import "server-only";

/**
 * Every server secret is read dynamically from `process.env` (never inlined at
 * build time, never exposed as NEXT_PUBLIC_*). Reading dynamically also keeps
 * `next build` working without any configuration.
 */

export function env(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function isVercel(): boolean {
  return Boolean(process.env.VERCEL);
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** Public base URL. Never derived from the request Host header (anti-spoofing). */
export function appUrl(): string {
  const configured = env("APP_URL");
  if (configured) return configured.replace(/\/+$/, "");
  const vercel = env("VERCEL_PROJECT_PRODUCTION_URL") ?? env("VERCEL_URL");
  if (vercel) return `https://${vercel.replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}

export function link(path: string): string {
  return `${appUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

export function poolMax(): number {
  const raw = Number(env("DATABASE_POOL_MAX") ?? 10);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 50) : 10;
}

export function notificationSchedulerEnabled(): boolean {
  const raw = env("NOTIFICATION_SCHEDULER");
  if (raw === "false") return false;
  if (raw === "true") return true;
  return !isVercel();
}

export function aiConfig() {
  return {
    provider: (env("AI_PROVIDER") ?? "").toLowerCase() || undefined,
    apiKey: env("AI_API_KEY"),
    model: env("AI_MODEL"),
    baseUrl: env("AI_BASE_URL"),
    dailyLimit: Number(env("AI_DAILY_LIMIT") ?? 50) || 50,
    maxTokens: Number(env("AI_MAX_TOKENS") ?? 2000) || 2000,
    fallbackProvider: (env("AI_FALLBACK_PROVIDER") ?? "").toLowerCase() || undefined,
    fallbackApiKey: env("AI_FALLBACK_API_KEY"),
    fallbackModel: env("AI_FALLBACK_MODEL"),
    fallbackBaseUrl: env("AI_FALLBACK_BASE_URL"),
  };
}

export function emailConfig() {
  const smtp = smtpConfig();
  const apiKey = env("RESEND_API_KEY");
  const requested = (env("EMAIL_TRANSPORT") ?? "").toLowerCase();
  const transport: "resend" | "smtp" | "none" =
    requested === "smtp"
      ? smtp.host && smtp.pass
        ? "smtp"
        : "none"
      : requested === "resend"
        ? apiKey
          ? "resend"
          : "none"
        : apiKey
          ? "resend"
          : smtp.host && smtp.pass
            ? "smtp"
            : "none";
  return {
    apiKey,
    transport,
    // Without Resend the sensible sender is the SMTP mailbox itself.
    from: env("EMAIL_FROM") ?? (smtp.user ? `NOBTY <${smtp.user}>` : "NOBTY <onboarding@resend.dev>"),
    replyTo: env("EMAIL_REPLY_TO"),
    webhookSecret: env("RESEND_WEBHOOK_SECRET"),
    smtp,
  };
}

/**
 * Generic SMTP transport, so a mailbox can send to real customers even when no
 * domain is verified with an email API. Works with Gmail app passwords, Brevo,
 * SendGrid, Mailgun, Amazon SES or any relay.
 */
export function smtpConfig() {
  const port = Number(env("SMTP_PORT") ?? 587) || 587;
  return {
    host: env("SMTP_HOST") ?? "",
    port,
    secure: (env("SMTP_SECURE") ?? "").toLowerCase() === "true" || port === 465,
    user: env("SMTP_USER") ?? "",
    pass: env("SMTP_PASS") ?? "",
  };
}

export function whatsappConfig() {
  return {
    token: env("WHATSAPP_TOKEN"),
    phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"),
    businessAccountId: env("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    appSecret: env("WHATSAPP_APP_SECRET"),
    verifyToken: env("WHATSAPP_VERIFY_TOKEN"),
    displayNumber: env("WHATSAPP_DISPLAY_NUMBER"),
    apiVersion: env("WHATSAPP_API_VERSION") ?? "v26.0",
    defaultCountryCode: env("WHATSAPP_DEFAULT_COUNTRY_CODE") ?? "20",
    templateBooking: env("WHATSAPP_TEMPLATE_BOOKING") ?? "nobty_booking",
    templateReminder: env("WHATSAPP_TEMPLATE_REMINDER") ?? "nobty_reminder",
    templateQueue: env("WHATSAPP_TEMPLATE_QUEUE") ?? "nobty_queue",
  };
}

/** Safe summary for the admin integrations page: presence only, never values. */
export function integrationStatus() {
  const mail = emailConfig();
  const wa = whatsappConfig();
  const ai = aiConfig();
  return {
    email: {
      configured: mail.transport !== "none",
      transport: mail.transport,
      from: mail.from,
      webhook: Boolean(mail.webhookSecret),
    },
    whatsapp: {
      configured: Boolean(wa.token && wa.phoneNumberId),
      displayNumber: wa.displayNumber ?? null,
      webhook: Boolean(wa.appSecret && wa.verifyToken),
      apiVersion: wa.apiVersion,
    },
    ai: {
      configured: Boolean(ai.apiKey),
      provider: ai.provider ?? "rule-engine",
      model: ai.model ?? null,
      fallback: ai.fallbackProvider ?? null,
    },
    cron: { configured: Boolean(env("CRON_SECRET")), scheduler: notificationSchedulerEnabled() },
    database: { configured: Boolean(env("DATABASE_URL")) },
  };
}
