/**
 * Parsing numbers the way people actually type them.
 *
 * A `<input type="number">` is a trap in an Arabic-first product: the browser
 * refuses `١٥٠` and `150,50`, and the form then submits an empty string — the user
 * sees "check the values" and concludes the site does not accept their service.
 * These helpers accept the same text in a plain text input and normalise it once,
 * server-side, so one code path validates every entry.
 */

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EXTENDED_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹";

/** Converts Arabic-Indic digits and the Arabic separators to ASCII. */
export function normalizeDigits(raw: string): string {
  let out = "";
  for (const char of raw) {
    const arabic = ARABIC_INDIC.indexOf(char);
    if (arabic >= 0) {
      out += String(arabic);
      continue;
    }
    const extended = EXTENDED_ARABIC_INDIC.indexOf(char);
    if (extended >= 0) {
      out += String(extended);
      continue;
    }
    // Arabic decimal separator, thousands separator, comma, and any kind of space.
    if (char === "٫" || char === "٬" || char === ",") {
      out += char === "٬" ? "" : ".";
      continue;
    }
    if (char === "\u00a0" || char === "\u202f" || char === " ") continue;
    out += char;
  }
  return out;
}

/**
 * Reads a non-negative money amount: `150`, `150.5`, `150,50`, `١٥٠`, `1 200`.
 * Rejects anything with more than two decimals rather than silently rounding.
 */
export function parseMoney(raw: unknown, max = 1_000_000): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = normalizeDigits(String(raw)).trim();
  if (!cleaned) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0 || value > max) return null;
  return Math.round(value * 100) / 100;
}

/** Reads a whole number of minutes: `30`, `٣٠`, `45`. */
export function parseWholeNumber(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = normalizeDigits(String(raw)).trim();
  if (!cleaned) return null;
  if (!/^\d{1,4}(\.0{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}
