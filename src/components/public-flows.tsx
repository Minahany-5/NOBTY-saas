"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clock, Loader2, Ticket } from "lucide-react";
import {
  cancelPublicBookingAction,
  joinQueueAction,
  reschedulePublicBookingAction,
  type ActionState,
} from "@/actions/booking";
import { t, type Locale } from "@/lib/i18n";
import { CopyField, SubmitButton } from "./ui-client";

function ErrorNote({ error, locale }: { error?: string; locale: Locale }) {
  if (!error) return null;
  const key =
    error === "slot"
      ? "booking.error.slot"
      : error === "tooLate"
        ? "booking.tooLate"
        : error === "rate"
          ? "auth.error.rate"
          : error === "closed"
            ? "booking.error.closed"
            : error === "subscription"
              ? "booking.error.subscription"
              : "booking.error.invalid";
  return <div className="alert alert-error">{t(locale, key)}</div>;
}

/* ------------------------------ Queue join ------------------------------- */

export function QueueJoinForm({
  slug,
  locale,
  services,
  staff,
  branches = [],
}: {
  slug: string;
  locale: Locale;
  services: { id: string; name: string; nameAr: string | null; durationMinutes: number }[];
  staff: { id: string; name: string }[];
  /** Only sent when the business has more than one branch. */
  branches?: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(joinQueueAction, {});

  if (state.ok && state.manageToken) {
    const trackUrl = `/track/${state.manageToken}`;
    return (
      <div className="grid gap-4 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
          <Ticket size={22} />
        </div>
        <div>
          <h2 className="text-lg font-semibold">{t(locale, "queue.joined")}</h2>
          <p className="mt-1 text-sm muted">{t(locale, "queue.peopleAhead", { count: "…" })}</p>
        </div>
        <div className="text-start">
          <p className="mb-1 text-xs font-medium muted">{t(locale, "booking.manage")}</p>
          <CopyField value={trackUrl} absolute />
        </div>
        <a href={`/track/${state.manageToken}`} className="btn btn-primary">
          {locale === "ar" ? "تابع دورك" : "Track my place"}
        </a>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-3">
      <ErrorNote error={state.error} locale={locale} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="locale" value={locale} />
      <div className="field">
        <label className="label" htmlFor="queue-name">
          {t(locale, "common.name")}
        </label>
        <input id="queue-name" name="name" required minLength={2} className="input" autoComplete="name" />
      </div>
      <div className="field">
        <label className="label" htmlFor="queue-phone">
          {t(locale, "common.phone")}
        </label>
        <input id="queue-phone" name="phone" required minLength={6} className="input" inputMode="tel" autoComplete="tel" />
      </div>
      {services.length > 0 ? (
        <div className="field">
          <label className="label" htmlFor="queue-service">
            {t(locale, "common.service")}
          </label>
          {/* Required: the price snapshot on the ticket comes from here, and a
              ticket without a price cannot be counted as revenue. */}
          <select id="queue-service" name="serviceId" className="select" required>
            <option value="">—</option>
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {locale === "ar" && service.nameAr ? service.nameAr : service.name} · {service.durationMinutes}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {branches.length > 1 ? (
        <div className="field">
          <label className="label" htmlFor="queue-branch">
            {t(locale, "common.branch")}
          </label>
          {/* Without a branch the ticket cannot be routed to the branch manager. */}
          <select id="queue-branch" name="branchId" className="select" required defaultValue="">
            <option value="">—</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {staff.length > 0 ? (
        <div className="field">
          <label className="label" htmlFor="queue-staff">
            {t(locale, "common.staff")} <span className="font-normal">({t(locale, "common.optional")})</span>
          </label>
          <select id="queue-staff" name="staffId" className="select">
            <option value="">{t(locale, "booking.anyStaff")}</option>
            {staff.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <SubmitButton className="btn btn-primary w-full" pendingLabel={t(locale, "common.loading")}>
        {pending ? <Loader2 size={15} className="animate-spin" /> : <Ticket size={15} />}
        {t(locale, "queue.join")}
      </SubmitButton>
    </form>
  );
}

/* ------------------------------ Queue ticket ------------------------------ */

type TicketState = {
  ticketNumber: number;
  status: string;
  position: number;
  estimatedWaitMinutes: number;
  businessName: string;
  servingNumber: number | null;
  waiting: number;
};

export function QueueTicket({ token, locale, initial }: { token: string; locale: Locale; initial: TicketState }) {
  const [state, setState] = useState<TicketState>(initial);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch(`/api/queue/${token}`, { cache: "no-store" });
        if (!response.ok) return;
        setState((await response.json()) as TicketState);
      } catch {
        // offline — keep the last known state
      }
    };
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [token]);

  return (
    <div className="grid gap-4 text-center">
      <div>
        <p className="text-xs uppercase tracking-[0.2em] muted">{t(locale, "queue.yourNumber")}</p>
        <p className="text-6xl font-bold tabular-nums" style={{ color: "var(--brand)" }}>
          #{state.ticketNumber}
        </p>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        {state.status === "called" || state.status === "serving" ? (
          <p className="text-lg font-semibold">{t(locale, "queue.youAreNext")}</p>
        ) : (
          <>
            <p className="text-sm muted">{t(locale, "queue.position")}</p>
            <p className="text-3xl font-semibold tabular-nums">{Math.max(1, state.position)}</p>
            <p className="mt-1 text-xs muted">
              {t(locale, "queue.estimated", { minutes: Math.max(0, state.estimatedWaitMinutes) })}
            </p>
          </>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg border border-[var(--border)] p-2">
          <dt className="text-xs muted">{t(locale, "queue.displayTitle")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{state.servingNumber ? `#${state.servingNumber}` : "—"}</dd>
        </div>
        <div className="rounded-lg border border-[var(--border)] p-2">
          <dt className="text-xs muted">{t(locale, "queue.waiting")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{state.waiting}</dd>
        </div>
      </dl>

      <p className="text-xs muted">
        {locale === "ar"
          ? "اترك هذه الصفحة مفتوحة — تتحدث تلقائيًا كل ١٠ ثوانٍ."
          : "Keep this page open — it refreshes automatically every 10 seconds."}
      </p>
    </div>
  );
}

/* ----------------------------- Manage booking ----------------------------- */

export function ManageBooking({
  token,
  slug,
  locale,
  serviceId,
  staffId,
  branchId,
  canModify,
  today,
}: {
  token: string;
  slug: string;
  locale: Locale;
  serviceId: string | null;
  staffId: string | null;
  branchId: string | null;
  canModify: boolean;
  today: string;
}) {
  const router = useRouter();
  const [cancelState, cancelAction] = useActionState<ActionState, FormData>(cancelPublicBookingAction, {});
  const [resState, resAction, resPending] = useActionState<ActionState, FormData>(reschedulePublicBookingAction, {});
  const [mode, setMode] = useState<"idle" | "reschedule">("idle");
  const [date, setDate] = useState(today);
  const [slots, setSlots] = useState<{ start: string; label: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(false);

  async function fetchSlots(nextDate: string) {
    if (!serviceId || !nextDate) return;
    setLoading(true);
    setSelected("");
    setSlots([]);
    const params = new URLSearchParams({ slug, serviceId, date: nextDate, locale });
    if (staffId) params.set("staffId", staffId);
    if (branchId) params.set("branchId", branchId);
    try {
      const response = await fetch(`/api/availability?${params.toString()}`);
      if (!response.ok) throw new Error("availability");
      const data = (await response.json()) as { slots: { start: string; label: string }[] };
      setSlots(data.slots ?? []);
    } catch {
      setSlots([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (resState.ok) router.refresh();
  }, [resState.ok, router]);

  if (cancelState.ok) {
    return (
      <div className="grid gap-3 text-center">
        <div className="alert alert-success">{t(locale, "booking.cancelledTitle")}</div>
        <a href={`/b/${slug}`} className="btn btn-primary">
          {locale === "ar" ? "احجز موعدًا جديدًا" : "Book again"}
        </a>
      </div>
    );
  }

  if (!canModify) {
    return <div className="alert alert-error">{t(locale, "booking.tooLate")}</div>;
  }

  return (
    <div className="grid gap-3">
      {resState.ok ? <div className="alert alert-success">{t(locale, "booking.confirmedTitle")}</div> : null}
      <ErrorNote error={cancelState.error ?? resState.error} locale={locale} />

      {mode === "idle" ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setMode("reschedule");
              void fetchSlots(date);
            }}
          >
            <Clock size={15} />
            {t(locale, "booking.reschedule")}
          </button>
          <form
            action={cancelAction}
            onSubmit={(event) => {
              if (!window.confirm(t(locale, "booking.cancelConfirm"))) event.preventDefault();
            }}
          >
            <input type="hidden" name="token" value={token} />
            <SubmitButton className="btn btn-ghost w-full" pendingLabel="…">
              {t(locale, "booking.cancelBooking")}
            </SubmitButton>
          </form>
        </div>
      ) : (
        <form action={resAction} className="grid gap-3">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="startIso" value={selected} />
          <div className="field">
            <label className="label" htmlFor="reschedule-date">
              {t(locale, "common.date")}
            </label>
            <input
              id="reschedule-date"
              type="date"
              className="input"
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                void fetchSlots(event.target.value);
              }}
            />
          </div>
          {loading ? (
            <p className="text-xs muted">{t(locale, "appointments.slotsLoading")}</p>
          ) : slots.length === 0 ? (
            <p className="empty rounded-xl border border-[var(--border)]">{t(locale, "booking.noSlots")}</p>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {slots.map((slot) => (
                <button
                  key={slot.start}
                  type="button"
                  className="slot"
                  data-selected={selected === slot.start}
                  onClick={() => setSelected(slot.start)}
                >
                  {slot.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setMode("idle")}>
              {t(locale, "common.cancel")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={!selected || resPending}>
              {resPending ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              {t(locale, "booking.reschedule")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/* -------------------------------- Auto refresh --------------------------- */

export function AutoRefresh({ seconds = 15 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
