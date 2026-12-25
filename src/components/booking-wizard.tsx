"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, CalendarDays, Clock, Loader2, Plus, Scissors } from "lucide-react";
import { createAppointmentAction, createPublicBookingAction, type ActionState } from "@/actions/booking";
import { t, type Locale } from "@/lib/i18n";
import { CopyField } from "./ui-client";

type Service = { id: string; name: string; nameAr: string | null; price: string; durationMinutes: number };
type StaffOption = { id: string; name: string; color: string; serviceIds: string[] };
type BranchOption = { id: string; name: string };
type CustomerOption = { id: string; name: string; phone: string };
type Slot = { start: string; label: string; staffIds: string[] };

export function BookingWizard({
  mode,
  slug,
  locale,
  currency,
  services,
  staff,
  branches,
  customers = [],
  defaultBranchId,
  today,
}: {
  mode: "public" | "dashboard";
  slug: string;
  locale: Locale;
  currency: string;
  services: Service[];
  staff: StaffOption[];
  branches: BranchOption[];
  customers?: CustomerOption[];
  defaultBranchId?: string;
  /** "Today" in the business timezone, computed by the server component. */
  today: string;
}) {
  const action = mode === "public" ? createPublicBookingAction : createAppointmentAction;
  const [state, submit, pending] = useActionState<ActionState, FormData>(action, {});

  const [step, setStep] = useState(0);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [branchId, setBranchId] = useState(defaultBranchId ?? branches[0]?.id ?? "");
  const [staffId, setStaffId] = useState("");
  const [date, setDate] = useState(today);
  const [startIso, setStartIso] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(false);
  const [closed, setClosed] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [newCustomer, setNewCustomer] = useState(false);

  const selectedService = useMemo(() => services.find((service) => service.id === serviceId), [serviceId, services]);
  const eligibleStaff = useMemo(
    () => staff.filter((member) => !serviceId || member.serviceIds.includes(serviceId)),
    [staff, serviceId],
  );

  /**
   * Availability is fetched from explicit handlers (step changes, date/staff
   * changes) rather than an effect: no cascading renders, and no duplicate
   * request when a step is revisited.
   */
  async function fetchSlots(overrides: Partial<{ serviceId: string; date: string; staffId: string; branchId: string }> = {}) {
    const nextService = overrides.serviceId ?? serviceId;
    const nextDate = overrides.date ?? date;
    if (!nextService || !nextDate) return;
    const nextStaff = overrides.staffId ?? staffId;
    const nextBranch = overrides.branchId ?? branchId;

    setLoading(true);
    setStartIso("");
    setSlots([]);
    const params = new URLSearchParams({ serviceId: nextService, date: nextDate, locale });
    if (slug) params.set("slug", slug);
    if (nextStaff) params.set("staffId", nextStaff);
    if (nextBranch) params.set("branchId", nextBranch);

    try {
      const response = await fetch(`/api/availability?${params.toString()}`);
      if (!response.ok) throw new Error("availability");
      const data = (await response.json()) as { slots: Slot[]; closed: boolean };
      setSlots(data.slots ?? []);
      setClosed(Boolean(data.closed));
    } catch {
      setSlots([]);
    } finally {
      setLoading(false);
    }
  }

  if (state.ok) {
    const manageLink =
      state.manageToken && typeof window !== "undefined"
        ? `${window.location.origin}/booking/${state.manageToken}`
        : "";
    return (
      <div className="grid gap-4 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
          <Check size={22} />
        </div>
        <div>
          <h3 className="text-lg font-semibold">{t(locale, "booking.confirmedTitle")}</h3>
          <p className="mt-1 text-sm muted">{t(locale, "booking.confirmedBody")}</p>
        </div>
        {manageLink ? (
          <div className="text-start">
            <p className="mb-1 text-xs font-medium muted">{t(locale, "booking.manage")}</p>
            <CopyField value={manageLink} />
          </div>
        ) : null}
        <div className="flex flex-wrap justify-center gap-2">
          {mode === "dashboard" ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setStep(0);
                setStartIso("");
                setSlots([]);
                setCustomerId("");
              }}
            >
              {t(locale, "appointments.new")}
            </button>
          ) : null}
          <a className="btn btn-primary" href={mode === "public" ? `/b/${slug}` : "/dashboard/appointments"}>
            {t(locale, "common.back")}
          </a>
        </div>
      </div>
    );
  }

  const errorKey =
    state.error === "conflict" || state.error === "slot"
      ? "booking.error.slot"
      : state.error === "invalid"
        ? "booking.error.invalid"
        : state.error === "rate"
          ? "auth.error.rate"
          : null;

  const steps = [t(locale, "booking.step.service"), t(locale, "booking.step.time"), t(locale, "booking.step.details")];

  return (
    <div className="grid gap-4">
      <ol className="flex items-center gap-2 text-xs">
        {steps.map((label, index) => (
          <li key={label} className="flex items-center gap-2">
            <span
              className="grid size-5 place-items-center rounded-full text-[10px] font-bold"
              style={
                index <= step
                  ? { background: "var(--brand)", color: "var(--brand-fg)" }
                  : { background: "var(--surface-2)", color: "var(--muted)", border: "1px solid var(--border)" }
              }
            >
              {index + 1}
            </span>
            <span className={index === step ? "font-semibold" : "muted"}>{label}</span>
            {index < steps.length - 1 ? <span className="mx-1 h-px w-4 bg-[var(--border)]" /> : null}
          </li>
        ))}
      </ol>

      {errorKey ? <div className="alert alert-error">{t(locale, errorKey)}</div> : null}

      {step === 0 ? (
        <div className="grid gap-4">
          {services.length === 0 ? (
            <div className="empty grid gap-2">
              <Scissors size={22} />
              <p className="text-sm font-semibold">
                {t(locale, mode === "public" ? "booking.noServicesPublicTitle" : "booking.noServicesTitle")}
              </p>
              <p className="text-xs muted">
                {t(locale, mode === "public" ? "booking.noServicesPublicHint" : "booking.noServicesHint")}
              </p>
              {mode === "dashboard" ? (
                <Link href="/dashboard/catalog?new=service" className="btn btn-primary justify-self-start">
                  <Plus size={15} />
                  {t(locale, "catalog.newService")}
                </Link>
              ) : null}
            </div>
          ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {services.map((service) => (
              <button
                key={service.id}
                type="button"
                onClick={() => {
                  setServiceId(service.id);
                  setStaffId("");
                }}
                className="card flex items-start justify-between gap-3 p-3 text-start transition"
                style={
                  serviceId === service.id
                    ? { borderColor: "var(--brand)", boxShadow: "0 0 0 1px var(--brand)" }
                    : undefined
                }
              >
                <div>
                  <div className="text-sm font-semibold">
                    {locale === "ar" && service.nameAr ? service.nameAr : service.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs muted">
                    <Clock size={12} /> {service.durationMinutes} {t(locale, "common.minutes")}
                  </div>
                </div>
                <div className="text-sm font-semibold tabular-nums">
                  {Number(service.price).toLocaleString("en-US")} {currency}
                </div>
              </button>
            ))}
          </div>
          )}

          {branches.length > 1 ? (
            <div className="field">
              <label className="label" htmlFor="branch">
                {t(locale, "appointments.form.selectBranch")}
              </label>
              <select
                id="branch"
                className="select"
                value={branchId}
                onChange={(event) => {
                  setBranchId(event.target.value);
                  setStartIso("");
                }}
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {services.length > 0 ? (
            <div className="flex justify-end">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!serviceId}
                onClick={() => {
                  setStep(1);
                  void fetchSlots();
                }}
              >
                {t(locale, "common.next")}
                <ArrowRight size={15} className="rtl:hidden" />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label" htmlFor="date">
                {t(locale, "common.date")}
              </label>
              <input
                id="date"
                type="date"
                className="input"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  void fetchSlots({ date: event.target.value });
                }}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="staff">
                {t(locale, "common.staff")}
              </label>
              <select
                id="staff"
                className="select"
                value={staffId}
                onChange={(event) => {
                  setStaffId(event.target.value);
                  void fetchSlots({ staffId: event.target.value });
                }}
              >
                <option value="">{t(locale, "booking.anyStaff")}</option>
                {eligibleStaff.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2 text-xs muted">
              <CalendarDays size={13} />
              {loading ? t(locale, "appointments.slotsLoading") : t(locale, "appointments.pickSlot")}
            </div>
            {loading ? (
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {Array.from({ length: 12 }).map((_, index) => (
                  <div key={index} className="h-9 animate-pulse rounded-lg bg-[var(--surface-2)]" />
                ))}
              </div>
            ) : slots.length > 0 ? (
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {slots.map((slot) => (
                  <button
                    key={slot.start}
                    type="button"
                    className="slot"
                    data-selected={startIso === slot.start}
                    onClick={() => setStartIso(slot.start)}
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="empty rounded-xl border border-[var(--border)]">
                {closed ? t(locale, "booking.closed") : t(locale, "booking.noSlots")}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(0)}>
              <ArrowLeft size={15} className="rtl:hidden" />
              {t(locale, "common.back")}
            </button>
            <button type="button" className="btn btn-primary" disabled={!startIso} onClick={() => setStep(2)}>
              {t(locale, "common.next")}
              <ArrowRight size={15} className="rtl:hidden" />
            </button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <form action={submit} className="grid gap-3">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="serviceId" value={serviceId} />
          <input type="hidden" name="staffId" value={staffId} />
          <input type="hidden" name="branchId" value={branchId} />
          <input type="hidden" name="startIso" value={startIso} />
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="customerId" value={customerId} />

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                {locale === "ar" && selectedService?.nameAr ? selectedService.nameAr : selectedService?.name}
              </span>
              <span className="tabular-nums">
                {Number(selectedService?.price ?? 0).toLocaleString("en-US")} {currency}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs muted">
              <CalendarDays size={12} />
              {date}
              <Clock size={12} />
              {slots.find((slot) => slot.start === startIso)?.label ?? ""}
            </div>
          </div>

          {mode === "dashboard" && customers.length > 0 ? (
            <div className="field">
              <div className="flex items-center justify-between">
                <label className="label" htmlFor="customerIdSelect">
                  {t(locale, "appointments.form.customer")}
                </label>
                <button type="button" className="text-xs font-medium" style={{ color: "var(--brand)" }} onClick={() => setNewCustomer((value) => !value)}>
                  {newCustomer ? t(locale, "common.close") : t(locale, "appointments.form.newCustomer")}
                </button>
              </div>
              {!newCustomer ? (
                <select
                  id="customerIdSelect"
                  className="select"
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                >
                  <option value="">{t(locale, "appointments.form.newCustomer")}</option>
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.name} · {customer.phone}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}

          {!customerId ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="field">
                <label className="label" htmlFor="name">
                  {t(locale, "common.name")}
                </label>
                <input id="name" name="name" required minLength={2} className="input" autoComplete="name" />
              </div>
              <div className="field">
                <label className="label" htmlFor="phone">
                  {t(locale, "common.phone")}
                </label>
                <input id="phone" name="phone" required minLength={6} className="input" inputMode="tel" autoComplete="tel" />
              </div>
            </div>
          ) : null}

          <div className="field">
            <label className="label" htmlFor="email">
              {t(locale, "common.email")} <span className="font-normal">({t(locale, "common.optional")})</span>
            </label>
            <input id="email" name="email" type="email" className="input" autoComplete="email" />
          </div>
          <div className="field">
            <label className="label" htmlFor="notes">
              {t(locale, "common.notes")} <span className="font-normal">({t(locale, "common.optional")})</span>
            </label>
            <textarea id="notes" name="notes" className="textarea" rows={2} />
          </div>

          <div className="flex items-center justify-between gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(1)} disabled={pending}>
              <ArrowLeft size={15} className="rtl:hidden" />
              {t(locale, "common.back")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              {t(locale, "booking.confirm")}
            </button>
          </div>
          <p className="text-center text-[11px] muted">{t(locale, "booking.minNotice")}</p>
        </form>
      ) : null}

    </div>
  );
}
