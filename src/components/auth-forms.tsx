"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, ArrowRight } from "lucide-react";
import {
  loginAction,
  registerAction,
  requestPasswordResetAction,
  resetPasswordAction,
  logoutAction,
  type AuthState,
} from "@/actions/auth";
import { t, type Locale } from "@/lib/i18n";
import { SubmitButton } from "./ui-client";

function ErrorBanner({ code, locale }: { code?: string; locale: Locale }) {
  if (!code) return null;
  const key =
    code === "rate"
      ? "auth.error.rate"
      : code === "exists"
        ? "auth.error.exists"
        : code === "mismatch"
          ? "auth.error.mismatch"
          : code === "weak"
            ? "auth.error.weak"
            : code === "expired"
              ? "auth.error.expired"
              : "auth.error.invalid";
  return (
    <div className="alert alert-error flex items-start gap-2">
      <AlertCircle size={15} className="mt-0.5 shrink-0" />
      <span>
        {t(locale, key)}
        {code === "exists" ? (
          <>
            {" "}
            <Link href="/login" className="font-semibold underline">
              {t(locale, "nav.login")}
            </Link>
          </>
        ) : null}
      </span>
    </div>
  );
}

function Success({ children }: { children: React.ReactNode }) {
  return (
    <div className="alert alert-success flex items-start gap-2">
      <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function LoginForm({
  locale,
  next,
  signedOut,
  reset,
}: {
  locale: Locale;
  next?: string;
  signedOut?: boolean;
  reset?: boolean;
}) {
  const [state, action] = useActionState<AuthState, FormData>(loginAction, {});
  return (
    <form action={action} className="grid gap-4">
      {reset ? <Success>{t(locale, "auth.reset.done")}</Success> : null}
      {signedOut ? <Success>{t(locale, "auth.signedOut")}</Success> : null}
      <ErrorBanner code={state.error} locale={locale} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <div className="field">
        <label className="label" htmlFor="email">
          {t(locale, "common.email")}
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className="input" />
      </div>
      <div className="field">
        <div className="flex items-center justify-between">
          <label className="label" htmlFor="password">
            {t(locale, "auth.field.password")}
          </label>
          <Link href="/forgot-password" className="text-xs font-medium" style={{ color: "var(--brand)" }}>
            {t(locale, "auth.login.forgot")}
          </Link>
        </div>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
      </div>
      <SubmitButton className="btn btn-primary w-full" pendingLabel={t(locale, "common.loading")}>
        {t(locale, "auth.login.submit")}
      </SubmitButton>
    </form>
  );
}

export function RegisterForm({ locale }: { locale: Locale }) {
  const [state, action] = useActionState<AuthState, FormData>(registerAction, {});
  return (
    <form action={action} className="grid gap-4">
      <ErrorBanner code={state.error} locale={locale} />
      <input type="hidden" name="locale" value={locale} />
      <div className="field">
        <label className="label" htmlFor="businessName">
          {t(locale, "auth.register.businessName")}
        </label>
        <input id="businessName" name="businessName" required minLength={2} className="input" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label className="label" htmlFor="name">
            {t(locale, "auth.register.yourName")}
          </label>
          <input id="name" name="name" required minLength={2} autoComplete="name" className="input" />
        </div>
        <div className="field">
          <label className="label" htmlFor="category">
            {locale === "ar" ? "نوع النشاط" : "Category"}
          </label>
          <select id="category" name="category" className="select" defaultValue="barbershop">
            <option value="barbershop">{locale === "ar" ? "حلاقة رجالي" : "Barbershop"}</option>
            <option value="salon">{locale === "ar" ? "صالون" : "Hair salon"}</option>
            <option value="spa">{locale === "ar" ? "سبا" : "Spa"}</option>
            <option value="clinic">{locale === "ar" ? "عيادة" : "Clinic"}</option>
            <option value="center">{locale === "ar" ? "مركز خدمة" : "Service centre"}</option>
          </select>
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor="email">
          {t(locale, "common.email")}
        </label>
        <input id="email" name="email" type="email" autoComplete="email" required className="input" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label className="label" htmlFor="password">
            {t(locale, "auth.register.password")}
          </label>
          <input
            id="password"
            name="password"
            type="password"
            minLength={10}
            autoComplete="new-password"
            required
            className="input"
          />
          <span className="hint">{t(locale, "auth.register.passwordHint")}</span>
        </div>
        <div className="field">
          <label className="label" htmlFor="confirm">
            {t(locale, "auth.field.confirm")}
          </label>
          <input id="confirm" name="confirm" type="password" minLength={10} autoComplete="new-password" required className="input" />
        </div>
      </div>
      <SubmitButton className="btn btn-primary w-full" pendingLabel={t(locale, "common.loading")}>
        {t(locale, "auth.register.submit")}
        <ArrowRight size={15} />
      </SubmitButton>
      <p className="text-center text-xs muted">
        {locale === "ar"
          ? "بإنشاء الحساب أنت توافق على الشروط وسياسة الخصوصية."
          : "By creating an account you agree to the terms and privacy policy."}
      </p>
    </form>
  );
}

export function ForgotForm({ locale }: { locale: Locale }) {
  const [state, action] = useActionState<AuthState, FormData>(requestPasswordResetAction, {});
  return (
    <form action={action} className="grid gap-4">
      <ErrorBanner code={state.error} locale={locale} />
      {state.ok ? <Success>{t(locale, "auth.forgot.sent")}</Success> : null}
      {state.devLink ? (
        <div className="alert">
          <p className="mb-1 font-medium">{locale === "ar" ? "رابط تجريبي (لا يوجد مزود بريد):" : "Dev link (no email provider configured):"}</p>
          <Link href={state.devLink} className="break-all text-xs underline">
            {state.devLink}
          </Link>
        </div>
      ) : null}
      <div className="field">
        <label className="label" htmlFor="email">
          {t(locale, "common.email")}
        </label>
        <input id="email" name="email" type="email" required autoComplete="email" className="input" />
      </div>
      <SubmitButton className="btn btn-primary w-full">{t(locale, "auth.forgot.submit")}</SubmitButton>
    </form>
  );
}

export function ResetForm({ locale, token }: { locale: Locale; token: string }) {
  const [state, action] = useActionState<AuthState, FormData>(resetPasswordAction, {});
  return (
    <form action={action} className="grid gap-4">
      <ErrorBanner code={state.error} locale={locale} />
      <input type="hidden" name="token" value={token} />
      <div className="field">
        <label className="label" htmlFor="password">
          {t(locale, "auth.reset.title")}
        </label>
        <input id="password" name="password" type="password" minLength={10} required autoComplete="new-password" className="input" />
        <span className="hint">{t(locale, "auth.register.passwordHint")}</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="confirm">
          {t(locale, "auth.field.confirm")}
        </label>
        <input id="confirm" name="confirm" type="password" minLength={10} required autoComplete="new-password" className="input" />
      </div>
      <SubmitButton className="btn btn-primary w-full">{t(locale, "auth.reset.submit")}</SubmitButton>
    </form>
  );
}

export function SignOutButton({ label }: { label: string }) {
  return (
    <form action={logoutAction}>
      <SubmitButton className="btn btn-ghost btn-sm w-full justify-start" pendingLabel="…">
        {label}
      </SubmitButton>
    </form>
  );
}
