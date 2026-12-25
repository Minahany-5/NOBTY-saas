"use client";

import { useActionState } from "react";
import { closeDrawerAction, recordPaymentAction, voidEntryAction, type FinanceResult } from "@/actions/finance";
import { t, type Locale } from "@/lib/i18n";
import { SubmitButton } from "./ui-client";

const METHODS = ["cash", "card", "instapay", "wallet", "other"] as const;

const ERROR_KEYS: Record<string, string> = {
  amount: "finance.errors.amount",
  method: "finance.errors.method",
  kind: "finance.errors.kind",
  note_required: "finance.errors.noteRequired",
  nothing_due: "finance.errors.nothingDue",
  exceeds_due: "finance.errors.exceedsDue",
  exceeds_refund: "finance.errors.exceedsRefund",
  discount_too_large: "finance.errors.discountTooLarge",
  forbidden: "finance.errors.forbidden",
  bill: "finance.errors.bill",
  missing: "finance.errors.missing",
  already_voided: "finance.errors.alreadyVoided",
  reason: "finance.errors.reason",
  empty: "finance.errors.empty",
  invalid: "finance.errors.invalid",
};

const MESSAGE_KEYS: Record<string, string> = {
  recorded: "finance.messages.recorded",
  recorded_split: "finance.messages.recordedSplit",
  recorded_adjustment: "finance.messages.recordedAdjustment",
  voided: "finance.messages.voided",
  drawer_balanced: "finance.messages.drawerBalanced",
  drawer_difference: "finance.messages.drawerDifference",
};

/**
 * The action returns codes, never sentences: the message is translated here so the
 * same refusal reads correctly in Arabic and English.
 */
function Feedback({ state, locale }: { state: FinanceResult; locale: Locale }) {
  if (state.error) {
    const key = ERROR_KEYS[state.error];
    return <div className="alert alert-error mt-2 text-xs">{key ? t(locale, key as never) : state.error}</div>;
  }
  if (state.ok && state.message) {
    const key = MESSAGE_KEYS[state.message];
    return <div className="alert alert-success mt-2 text-xs">{key ? t(locale, key as never) : state.message}</div>;
  }
  return null;
}

function MethodSelect({ name, defaultValue, locale }: { name: string; defaultValue?: string; locale: Locale }) {
  return (
    <select name={name} defaultValue={defaultValue ?? "cash"} className="select" aria-label={t(locale, "finance.field.method")}>
      {METHODS.map((method) => (
        <option key={method} value={method}>
          {t(locale, `finance.method.${method}` as never)}
        </option>
      ))}
    </select>
  );
}

/**
 * Records money against one bill. The amount defaults to what is still owed, and an
 * optional second method turns it into a split payment (cash + card).
 */
export function PaymentForm({
  billId,
  billKind,
  due,
  locale,
}: {
  billId: string;
  billKind: string;
  due: number;
  locale: Locale;
}) {
  const [state, action] = useActionState<FinanceResult, FormData>(recordPaymentAction, {});
  return (
    <form action={action} className="mt-2 grid gap-2">
      <input type="hidden" name="billId" value={billId} />
      <input type="hidden" name="billKind" value={billKind} />
      <input type="hidden" name="kind" value="charge" />
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="field">
          <span className="label">{t(locale, "finance.field.amount")}</span>
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            required
            defaultValue={due > 0 ? due.toFixed(2) : ""}
            className="input"
          />
        </label>
        <label className="field">
          <span className="label">{t(locale, "finance.field.method")}</span>
          <MethodSelect name="method" locale={locale} />
        </label>
        <label className="field">
          <span className="label">{t(locale, "finance.field.note")}</span>
          <input name="note" className="input" maxLength={200} placeholder={t(locale, "finance.field.noteHint")} />
        </label>
      </div>
      <details className="rounded border border-[var(--border)] p-2">
        <summary className="cursor-pointer text-xs muted">{t(locale, "finance.field.split")}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <label className="field">
            <span className="label">{t(locale, "finance.field.secondMethod")}</span>
            <select name="method2" defaultValue="" className="select">
              <option value="">{t(locale, "common.none")}</option>
              {METHODS.map((method) => (
                <option key={method} value={method}>
                  {t(locale, `finance.method.${method}` as never)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">{t(locale, "finance.field.secondAmount")}</span>
            <input name="amount2" type="text" inputMode="decimal" className="input" />
          </label>
        </div>
      </details>
      <div className="flex items-center gap-2">
        <SubmitButton className="btn btn-primary btn-sm" pendingLabel={t(locale, "common.saving")}>
          {t(locale, "finance.action.recordPayment")}
        </SubmitButton>
      </div>
      <Feedback state={state} locale={locale} />
    </form>
  );
}

/** Discount, surcharge or refund — all three need a reason, so they share one form. */
export function AdjustmentForm({
  billId,
  billKind,
  kind,
  max,
  locale,
}: {
  billId: string;
  billKind: string;
  kind: "adjustment" | "surcharge" | "refund";
  max: number;
  locale: Locale;
}) {
  const [state, action] = useActionState<FinanceResult, FormData>(recordPaymentAction, {});
  const label =
    kind === "refund"
      ? t(locale, "finance.action.refund")
      : kind === "surcharge"
        ? t(locale, "finance.action.addSurcharge")
        : t(locale, "finance.action.addDiscount");
  return (
    <form action={action} className="mt-2 grid gap-2">
      <input type="hidden" name="billId" value={billId} />
      <input type="hidden" name="billKind" value={billKind} />
      <input type="hidden" name="kind" value={kind} />
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="field">
          <span className="label">{t(locale, "finance.field.amount")}</span>
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            required
            max={max > 0 ? undefined : undefined}
            className="input"
            placeholder={max > 0 ? max.toFixed(2) : "0"}
          />
        </label>
        <label className="field">
          <span className="label">{t(locale, "finance.field.method")}</span>
          <MethodSelect name="method" defaultValue={kind === "refund" ? "cash" : "other"} locale={locale} />
        </label>
        <label className="field">
          <span className="label">{t(locale, "finance.field.reason")}</span>
          <input name="note" required minLength={3} maxLength={200} className="input" />
        </label>
      </div>
      <div>
        <SubmitButton className="btn btn-secondary btn-sm" pendingLabel={t(locale, "common.saving")}>
          {label}
        </SubmitButton>
      </div>
      <Feedback state={state} locale={locale} />
    </form>
  );
}

/** Voids one ledger row — manager only, and it never deletes anything. */
export function VoidEntryForm({ entryId, locale }: { entryId: string; locale: Locale }) {
  const [state, action] = useActionState<FinanceResult, FormData>(voidEntryAction, {});
  return (
    <form action={action} className="flex items-center gap-1">
      <input type="hidden" name="entryId" value={entryId} />
      <input
        name="reason"
        required
        minLength={3}
        maxLength={200}
        className="input input-sm w-28"
        placeholder={t(locale, "finance.field.reason")}
        aria-label={t(locale, "finance.field.reason")}
      />
      <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
        {t(locale, "finance.action.void")}
      </SubmitButton>
      <Feedback state={state} locale={locale} />
    </form>
  );
}

/** End-of-day drawer count for one branch. */
export function DrawerForm({
  branchId,
  day,
  expectedCash,
  locale,
}: {
  branchId: string;
  day: string;
  expectedCash: number;
  locale: Locale;
}) {
  const [state, action] = useActionState<FinanceResult, FormData>(closeDrawerAction, {});
  return (
    <form action={action} className="mt-2 grid gap-2">
      <input type="hidden" name="branchId" value={branchId} />
      <input type="hidden" name="day" value={day} />
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="field">
          <span className="label">{t(locale, "finance.field.countedCash")}</span>
          <input name="countedCash" type="text" inputMode="decimal" required className="input" placeholder={expectedCash.toFixed(2)} />
        </label>
        <label className="field sm:col-span-2">
          <span className="label">{t(locale, "finance.field.note")}</span>
          <input name="note" className="input" maxLength={200} />
        </label>
      </div>
      <div>
        <SubmitButton className="btn btn-primary btn-sm" pendingLabel={t(locale, "common.saving")}>
          {t(locale, "finance.action.closeDrawer")}
        </SubmitButton>
      </div>
      <Feedback state={state} locale={locale} />
    </form>
  );
}
