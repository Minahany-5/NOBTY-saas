import type { Locale } from "./i18n";

export function intlLocale(locale: Locale): string {
  return locale === "ar" ? "ar-EG" : "en-GB";
}

export function formatMoney(amount: number | string, currency: string, locale: Locale = "en"): string {
  const value = typeof amount === "string" ? Number(amount) : amount;
  try {
    return new Intl.NumberFormat(intlLocale(locale), {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
      minimumFractionDigits: 0,
    }).format(Number.isFinite(value) ? value : 0);
  } catch {
    return `${Number.isFinite(value) ? value : 0} ${currency}`;
  }
}

export function formatNumber(value: number, locale: Locale = "en"): string {
  return new Intl.NumberFormat(intlLocale(locale)).format(value);
}

export function formatDate(date: Date | string, timeZone: string, locale: Locale = "en"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function formatDateShort(date: Date | string, timeZone: string, locale: Locale = "en"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone,
    day: "numeric",
    month: "short",
  }).format(d);
}

export function formatTime(date: Date | string, timeZone: string, locale: Locale = "en"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: locale === "en",
  }).format(d);
}

export function formatDateTime(
  date: Date | string,
  timeZone: string,
  locale: Locale = "en",
): string {
  return `${formatDate(date, timeZone, locale)} · ${formatTime(date, timeZone, locale)}`;
}

export function monthLabel(dateKey: string, locale: Locale = "en"): string {
  const [y, m] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
