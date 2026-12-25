"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";
import { createBusinessAction, type ActionState } from "@/actions/booking";
import { t } from "@/lib/i18n";
import { SubmitButton } from "@/components/ui-client";

export default function OnboardingPage() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createBusinessAction, {});
  const locale = "en";

  return (
    <div className="mx-auto grid min-h-dvh max-w-md place-items-center px-4">
      <div className="card card-pad w-full">
        <h1 className="text-xl font-semibold tracking-tight">{t(locale, "onboarding.title")}</h1>
        <p className="mt-1 text-sm muted">{t(locale, "onboarding.subtitle")}</p>

        {state.ok ? (
          <div className="mt-4 grid gap-3">
            <div className="alert alert-success">{t(locale, "onboarding.create")} ✓</div>
            <Link href="/dashboard" className="btn btn-primary w-full">
              {t(locale, "nav.dashboard")}
            </Link>
          </div>
        ) : (
          <form action={action} className="mt-5 grid gap-3">
            {state.error === "exists" ? <div className="alert alert-error">{t(locale, "onboarding.exists")}</div> : null}
            {state.error && state.error !== "exists" ? (
              <div className="alert alert-error">{t(locale, "booking.error.invalid")}</div>
            ) : null}
            <div className="field">
              <label className="label" htmlFor="name">
                {t(locale, "onboarding.businessName")}
              </label>
              <input id="name" name="name" required minLength={2} className="input" />
            </div>
            <div className="field">
              <label className="label" htmlFor="category">
                {t(locale, "onboarding.category")}
              </label>
              <select id="category" name="category" className="select">
                <option value="barbershop">Barbershop</option>
                <option value="salon">Hair salon</option>
                <option value="spa">Spa</option>
                <option value="clinic">Clinic</option>
                <option value="center">Service centre</option>
              </select>
            </div>
            <div className="field">
              <label className="label" htmlFor="city">
                {t(locale, "onboarding.city")}
              </label>
              <input id="city" name="city" className="input" />
            </div>
            <SubmitButton className="btn btn-primary w-full" pendingLabel={t(locale, "common.loading")}>
              {pending ? <Loader2 size={15} className="animate-spin" /> : <ArrowRight size={15} />}
              {t(locale, "onboarding.create")}
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
