/** Timezone-safe helpers. Every business runs on its own IANA timezone. */

export const DEFAULT_TIMEZONE = "Africa/Cairo";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function partsInZone(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "0";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: get("weekday"),
  };
}

/** Offset of `timeZone` from UTC at `date`, in minutes (positive east of UTC). */
export function zoneOffsetMinutes(date: Date, timeZone: string): number {
  const p = partsInZone(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60_000);
}

/** `2026-12-24` + 600 minutes in `timeZone` → absolute Date. */
export function zonedToUtc(date: string, minutesOfDay: number, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const base = Date.UTC(year, month - 1, day, Math.floor(minutesOfDay / 60), minutesOfDay % 60, 0, 0);
  const first = base - zoneOffsetMinutes(new Date(base), timeZone) * 60_000;
  const corrected = base - zoneOffsetMinutes(new Date(first), timeZone) * 60_000;
  return new Date(corrected);
}

/** `YYYY-MM-DD` for `date` in `timeZone`. */
export function dateKey(date: Date, timeZone: string): string {
  const p = partsInZone(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Minutes since local midnight for `date` in `timeZone`. */
export function minutesOfDay(date: Date, timeZone: string): number {
  const p = partsInZone(date, timeZone);
  return p.hour * 60 + p.minute;
}

/** 0 = Sunday … 6 = Saturday, in `timeZone`. */
export function weekday(date: Date, timeZone: string): number {
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[partsInZone(date, timeZone).weekday] ?? 0;
}

export function isValidDateKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isValidTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function addDaysKey(dateKeyValue: string, days: number): string {
  const [y, m, d] = dateKeyValue.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

export function startOfDayUtc(dateKeyValue: string, timeZone: string): Date {
  return zonedToUtc(dateKeyValue, 0, timeZone);
}

export function endOfDayUtc(dateKeyValue: string, timeZone: string): Date {
  return zonedToUtc(dateKeyValue, 24 * 60, timeZone);
}

export function monthRange(dateKeyValue: string, timeZone: string) {
  const [y, m] = dateKeyValue.split("-").map(Number);
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { start: startOfDayUtc(first, timeZone), end: endOfDayUtc(last, timeZone), first, last };
}
