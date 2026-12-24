"use client";

import { useTransition } from "react";
import { Languages, Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

export function ThemeToggle({ current }: { current: "light" | "dark" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next = current === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon"
      aria-label={next === "dark" ? "Switch to dark theme" : "Switch to light theme"}
      disabled={pending}
      onClick={() => {
        setCookie("nobty_theme", next);
        document.documentElement.classList.toggle("dark", next === "dark");
        startTransition(() => router.refresh());
      }}
    >
      {current === "dark" ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

export function LocaleSwitch({ current }: { current: "en" | "ar" }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next = current === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      disabled={pending}
      onClick={() => {
        setCookie("nobty_locale", next);
        startTransition(() => router.refresh());
      }}
      aria-label={current === "ar" ? "Switch to English" : "التبديل إلى العربية"}
    >
      <Languages size={15} />
      {current === "ar" ? "EN" : "ع"}
    </button>
  );
}
