import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { isLocale, type Locale } from "./i18n";

export const LOCALE_COOKIE = "nobty_locale";
export const THEME_COOKIE = "nobty_theme";

export const resolveLocale = cache(async (fallback: Locale = "en"): Promise<Locale> => {
  const jar = await cookies();
  const value = jar.get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : fallback;
});

export const resolveTheme = cache(async (): Promise<"light" | "dark"> => {
  const jar = await cookies();
  return jar.get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
});

export function localeCookieOptions(maxAge = 60 * 60 * 24 * 365) {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: false,
    maxAge,
  };
}
