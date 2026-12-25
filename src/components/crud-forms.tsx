"use client";

import { useActionState, useEffect, useState, type ReactNode } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  deleteBranchAction,
  deleteServiceAction,
  deleteStaffAction,
  saveBranchAction,
  saveServiceAction,
  saveStaffAction,
  type ActionResult,
} from "@/actions/catalog";
import { saveCustomerAction, type CustomerResult } from "@/actions/customers";
import { inviteTeamMemberAction, updateBusinessAction, type SettingsResult } from "@/actions/settings";
import { submitPaymentAction, type BillingResult } from "@/actions/billing";
import { changePasswordAction, type AuthState } from "@/actions/auth";
import { savePlanAction, savePlatformSettingsAction, type AdminResult } from "@/actions/admin";
import { t, type Locale } from "@/lib/i18n";
import { Dialog, SubmitButton } from "./ui-client";

function Feedback({ state, locale }: { state: { ok?: boolean; error?: string } | undefined; locale: Locale }) {
  if (!state?.error) return null;
  const messages: Record<string, { en: string; ar: string }> = {
    invalid: { en: "Please check the values and try again.", ar: "تحقق من البيانات وحاول مجددًا." },
    limit: { en: "Your plan's limit is reached — upgrade to add more.", ar: "وصلت لحد باقتك — قم بالترقية." },
    duplicate: { en: "A record with this phone already exists.", ar: "يوجد سجل بهذا الهاتف بالفعل." },
    exists: { en: "This member is already on the team.", ar: "هذا العضو موجود بالفعل." },
    noUser: {
      en: "No NOBTY account uses that email — ask them to sign up first.",
      ar: "لا يوجد حساب نوبتي بهذا البريد — اطلب منه التسجيل أولًا.",
    },
    hours: { en: "Closing time must be after opening time.", ar: "وقت الإغلاق يجب أن يكون بعد الفتح." },
    timezone: { en: "That timezone is not recognised.", ar: "المنطقة الزمنية غير معروفة." },
    slug: { en: "That booking link is already taken.", ar: "رابط الحجز مستخدم بالفعل." },
    pending: {
      en: "You already have a payment awaiting verification.",
      ar: "لديك دفعة قيد المراجعة بالفعل.",
    },
    free: { en: "The free plan needs no payment.", ar: "الباقة المجانية لا تحتاج دفعًا." },
    forbidden: {
      en: "Your account is a staff member: only the owner or a manager can change services, staff and branches.",
      ar: "حسابك موظف: تعديل الخدمات والموظفين والفروع متاح للمالك أو المدير فقط.",
    },
    name: { en: "Write the service name (at least 2 letters).", ar: "اكتب اسم الخدمة (حرفان على الأقل)." },
    length: { en: "That name is too long (120 letters maximum).", ar: "الاسم طويل جدًا (١٢٠ حرفًا كحد أقصى)." },
    duration: {
      en: "Duration must be a whole number of minutes between 5 and 480.",
      ar: "المدة لازم تكون عدد دقائق صحيح بين ٥ و٤٨٠.",
    },
    buffer: {
      en: "The buffer must be whole minutes between 0 and 120.",
      ar: "الفاصل لازم يكون دقائق صحيحة بين ٠ و١٢٠.",
    },
    price: {
      en: "Write the price as a number, for example 150 or 150.50 (Arabic digits are fine).",
      ar: "اكتب السعر كرقم، مثال: ١٥٠ أو 150.50 (الأرقام العربية مقبولة).",
    },
    category: { en: "That category name is too long.", ar: "اسم الفئة طويل جدًا." },
    description: { en: "The description is too long (500 letters maximum).", ar: "الوصف طويل جدًا (٥٠٠ حرف كحد أقصى)." },
  };
  const message = messages[state.error]?.[locale] ?? state.error;
  return <div className="alert alert-error mb-3">{message}</div>;
}

export function DeleteButton({
  action,
  id,
  label,
  confirmText,
}: {
  action: (formData: FormData) => Promise<void>;
  id: string;
  label?: string;
  confirmText?: string;
}) {
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(confirmText ?? "Delete this item?")) event.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…" aria-label={label ?? "Delete"}>
        <Trash2 size={13} />
        {label}
      </SubmitButton>
    </form>
  );
}

/* ------------------------------- Services -------------------------------- */

type ServiceRow = {
  id: string;
  name: string;
  nameAr: string | null;
  durationMinutes: number;
  bufferMinutes: number;
  price: string;
  category: string | null;
  description: string | null;
};

export function ServiceDialog({
  locale,
  service,
  defaultOpen = false,
}: {
  locale: Locale;
  service?: ServiceRow;
  /** `?new=service` opens the dialog on load, so the form can be linked to and tested. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [state, action] = useActionState<ActionResult, FormData>(saveServiceAction, {});

  // Saving closes the dialog: the refreshed list behind it is the confirmation.
  // This is a deliberate reaction to the server's answer, not derived state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (state.ok) setOpen(false);
  }, [state]);
  return (
    <>
      <button
        type="button"
        className={service ? "btn btn-ghost btn-sm" : "btn btn-primary"}
        onClick={() => setOpen(true)}
      >
        {service ? <Pencil size={13} /> : <Plus size={16} />}
        {service ? "" : t(locale, "catalog.newService")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "catalog.newService")}>
        <Feedback state={state} locale={locale} />
        {state.ok ? <div className="alert alert-success mb-3">{t(locale, "catalog.saved")}</div> : null}
        <form action={action} className="grid gap-3">
          <input type="hidden" name="id" value={service?.id ?? ""} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "common.name")}</label>
              <input name="name" required defaultValue={service?.name} className="input" />
            </div>
            <div className="field">
              <label className="label">{locale === "ar" ? "الاسم بالعربية" : "Arabic name"}</label>
              <input name="nameAr" defaultValue={service?.nameAr ?? ""} className="input" dir="rtl" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="field">
              <label className="label">{t(locale, "common.duration")}</label>
              <input
                name="durationMinutes"
                type="text"
                inputMode="numeric"
                pattern="[0-9٠-٩۰-۹]{1,3}"
                maxLength={4}
                required
                defaultValue={service?.durationMinutes ?? 30}
                className="input"
              />
              <span className="hint">{locale === "ar" ? "دقائق" : "minutes"}</span>
            </div>
            <div className="field">
              <label className="label">{locale === "ar" ? "فاصل" : "Buffer"}</label>
              <input
                name="bufferMinutes"
                type="text"
                inputMode="numeric"
                pattern="[0-9٠-٩۰-۹]{0,3}"
                maxLength={4}
                defaultValue={service?.bufferMinutes ?? 0}
                className="input"
              />
              <span className="hint">{locale === "ar" ? "دقائق" : "minutes"}</span>
            </div>
            <div className="field">
              <label className="label">{t(locale, "common.price")}</label>
              <input
                name="price"
                type="text"
                inputMode="decimal"
                maxLength={12}
                required
                defaultValue={service?.price ?? "0"}
                className="input"
              />
              <span className="hint">{locale === "ar" ? "مثال: ١٥٠" : "e.g. 150"}</span>
            </div>
          </div>
          <div className="field">
            <label className="label">{locale === "ar" ? "الفئة" : "Category"}</label>
            <input name="category" defaultValue={service?.category ?? ""} maxLength={60} className="input" />
          </div>
          <div className="field">
            <label className="label">{t(locale, "common.notes")}</label>
            <textarea name="description" defaultValue={service?.description ?? ""} rows={2} maxLength={500} className="textarea" />
          </div>
          <SubmitButton>{t(locale, "common.save")}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}

/* --------------------------------- Staff --------------------------------- */

export function StaffDialog({
  locale,
  member,
  branches,
  services,
}: {
  locale: Locale;
  member?: {
    id: string;
    name: string;
    title: string | null;
    phone: string | null;
    email: string | null;
    branchId: string | null;
    color: string;
    commissionPercent: string;
    serviceIds: string[];
  };
  branches: { id: string; name: string }[];
  services: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<ActionResult, FormData>(saveStaffAction, {});
  return (
    <>
      <button
        type="button"
        className={member ? "btn btn-ghost btn-sm" : "btn btn-secondary"}
        onClick={() => setOpen(true)}
      >
        {member ? <Pencil size={13} /> : <Plus size={16} />}
        {member ? "" : t(locale, "catalog.newStaff")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "catalog.newStaff")}>
        <Feedback state={state} locale={locale} />
        {state.ok ? <div className="alert alert-success mb-3">{t(locale, "catalog.saved")}</div> : null}
        <form action={action} className="grid gap-3">
          <input type="hidden" name="id" value={member?.id ?? ""} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "common.name")}</label>
              <input name="name" required defaultValue={member?.name} className="input" />
            </div>
            <div className="field">
              <label className="label">{locale === "ar" ? "المسمى" : "Title"}</label>
              <input name="title" defaultValue={member?.title ?? ""} className="input" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "common.phone")}</label>
              <input name="phone" defaultValue={member?.phone ?? ""} className="input" inputMode="tel" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "common.email")}</label>
              <input name="email" type="email" defaultValue={member?.email ?? ""} className="input" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="field">
              <label className="label">{t(locale, "common.branch")}</label>
              <select name="branchId" defaultValue={member?.branchId ?? ""} className="select">
                <option value="">{t(locale, "common.all")}</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="label">{t(locale, "catalog.commission")}</label>
              <input
                name="commissionPercent"
                type="number"
                min={0}
                max={100}
                step="0.5"
                defaultValue={member?.commissionPercent ?? "0"}
                className="input"
              />
            </div>
            <div className="field">
              <label className="label">{t(locale, "catalog.color")}</label>
              <input name="color" type="color" defaultValue={member?.color ?? "#0f766e"} className="input h-[38px] p-1" />
            </div>
          </div>
          <div className="field">
            <label className="label">{t(locale, "catalog.assignedServices")}</label>
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border border-[var(--border)] p-2">
              {services.map((service) => (
                <label key={service.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="serviceIds"
                    value={service.id}
                    defaultChecked={member?.serviceIds.includes(service.id) ?? true}
                    className="size-4"
                  />
                  {service.name}
                </label>
              ))}
            </div>
          </div>
          <SubmitButton>{t(locale, "common.save")}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------- Branches ------------------------------- */

export function BranchDialog({
  locale,
  branch,
}: {
  locale: Locale;
  branch?: {
    id: string;
    name: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    openTime: string;
    closeTime: string;
    workingDays: number[];
    timezone: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<ActionResult, FormData>(saveBranchAction, {});
  const days =
    locale === "ar"
      ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
      : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return (
    <>
      <button type="button" className={branch ? "btn btn-ghost btn-sm" : "btn btn-primary"} onClick={() => setOpen(true)}>
        {branch ? <Pencil size={13} /> : <Plus size={16} />}
        {branch ? "" : t(locale, "branches.new")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "branches.new")}>
        <Feedback state={state} locale={locale} />
        {state.ok ? <div className="alert alert-success mb-3">{t(locale, "branches.saved")}</div> : null}
        <form action={action} className="grid gap-3">
          <input type="hidden" name="id" value={branch?.id ?? ""} />
          <div className="field">
            <label className="label">{t(locale, "common.name")}</label>
            <input name="name" required defaultValue={branch?.name} className="input" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "common.address")}</label>
              <input name="address" defaultValue={branch?.address ?? ""} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "common.city")}</label>
              <input name="city" defaultValue={branch?.city ?? ""} className="input" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="field">
              <label className="label">{t(locale, "branches.open")}</label>
              <input name="openTime" type="time" defaultValue={branch?.openTime ?? "10:00"} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "branches.close")}</label>
              <input name="closeTime" type="time" defaultValue={branch?.closeTime ?? "22:00"} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "common.time")}</label>
              <input name="timezone" defaultValue={branch?.timezone ?? "Africa/Cairo"} className="input" />
            </div>
          </div>
          <div className="field">
            <label className="label">{t(locale, "branches.days")}</label>
            <div className="flex flex-wrap gap-2">
              {days.map((day, index) => (
                <label key={day} className="badge cursor-pointer gap-1.5 py-1">
                  <input
                    type="checkbox"
                    name="workingDays"
                    value={index}
                    defaultChecked={branch ? branch.workingDays.includes(index) : index !== 5}
                    className="size-3.5"
                  />
                  {day}
                </label>
              ))}
            </div>
          </div>
          <SubmitButton>{t(locale, "common.save")}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------- Customers ------------------------------ */

export function CustomerDialog({
  locale,
  customer,
}: {
  locale: Locale;
  customer?: { id: string; name: string; phone: string; email: string | null; notes: string | null };
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<CustomerResult, FormData>(saveCustomerAction, {});
  return (
    <>
      <button type="button" className={customer ? "btn btn-ghost btn-sm" : "btn btn-primary"} onClick={() => setOpen(true)}>
        {customer ? <Pencil size={13} /> : <Plus size={16} />}
        {customer ? "" : t(locale, "customers.new")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "customers.new")}>
        <Feedback state={state} locale={locale} />
        {state.ok ? <div className="alert alert-success mb-3">{t(locale, "customers.created")}</div> : null}
        <form action={action} className="grid gap-3">
          <input type="hidden" name="id" value={customer?.id ?? ""} />
          <div className="field">
            <label className="label">{t(locale, "common.name")}</label>
            <input name="name" required defaultValue={customer?.name} className="input" autoComplete="name" />
          </div>
          <div className="field">
            <label className="label">{t(locale, "common.phone")}</label>
            <input
              name="phone"
              required
              defaultValue={customer?.phone}
              className="input"
              inputMode="tel"
              readOnly={Boolean(customer)}
              autoComplete="tel"
            />
            {customer ? (
              <span className="hint">{locale === "ar" ? "لا يمكن تغيير الهاتف" : "Phone cannot be changed"}</span>
            ) : null}
          </div>
          <div className="field">
            <label className="label">{t(locale, "common.email")}</label>
            <input name="email" type="email" defaultValue={customer?.email ?? ""} className="input" />
          </div>
          <div className="field">
            <label className="label">{t(locale, "common.notes")}</label>
            <textarea name="notes" rows={3} defaultValue={customer?.notes ?? ""} className="textarea" />
          </div>
          <SubmitButton>{t(locale, "common.save")}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}

/* -------------------------------- Settings ------------------------------- */

const TIMEZONES = [
  "Africa/Cairo",
  "Africa/Alexandria",
  "Asia/Riyadh",
  "Asia/Dubai",
  "Asia/Amman",
  "Europe/London",
  "Europe/Paris",
  "UTC",
];
const CURRENCIES = ["EGP", "SAR", "AED", "USD", "EUR", "GBP", "KWD", "QAR"];

export function SettingsForm({
  locale,
  business,
}: {
  locale: Locale;
  business: {
    name: string;
    slug: string;
    description: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    timezone: string;
    currency: string;
    locale: string;
    brandColor: string;
    cancellationWindowMinutes: number;
    slotIntervalMinutes: number;
    bookingEnabled: boolean;
    queueEnabled: boolean;
  };
}) {
  const [state, action] = useActionState<SettingsResult, FormData>(updateBusinessAction, {});
  return (
    <form action={action} className="grid gap-4">
      <Feedback state={state} locale={locale} />
      {state.ok ? <div className="alert alert-success">{t(locale, "settings.saved")}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field">
          <label className="label">{t(locale, "common.name")}</label>
          <input name="name" required defaultValue={business.name} className="input" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "settings.slug")}</label>
          <input name="slug" required defaultValue={business.slug} className="input" dir="ltr" />
          <span className="hint">{t(locale, "settings.slugHint", { slug: business.slug })}</span>
        </div>
        <div className="field">
          <label className="label">{t(locale, "common.phone")}</label>
          <input name="phone" defaultValue={business.phone ?? ""} className="input" inputMode="tel" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "common.email")}</label>
          <input name="email" type="email" defaultValue={business.email ?? ""} className="input" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "common.address")}</label>
          <input name="address" defaultValue={business.address ?? ""} className="input" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "common.city")}</label>
          <input name="city" defaultValue={business.city ?? ""} className="input" />
        </div>
      </div>

      <div className="field">
        <label className="label">{locale === "ar" ? "وصف النشاط" : "Description"}</label>
        <textarea name="description" rows={2} defaultValue={business.description ?? ""} className="textarea" />
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="field">
          <label className="label">{t(locale, "settings.timezone")}</label>
          <select name="timezone" defaultValue={business.timezone} className="select">
            {TIMEZONES.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label">{t(locale, "settings.currency")}</label>
          <select name="currency" defaultValue={business.currency} className="select">
            {CURRENCIES.map((currency) => (
              <option key={currency} value={currency}>
                {currency}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label">{t(locale, "settings.locale")}</label>
          <select name="locale" defaultValue={business.locale} className="select">
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="field">
          <label className="label">{t(locale, "settings.brandColor")}</label>
          <input name="brandColor" type="color" defaultValue={business.brandColor} className="input h-[38px] p-1" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "settings.cancellationWindow")}</label>
          <input
            name="cancellationWindowMinutes"
            type="number"
            min={0}
            step={30}
            defaultValue={business.cancellationWindowMinutes}
            className="input"
          />
        </div>
        <div className="field">
          <label className="label">{t(locale, "settings.slotInterval")}</label>
          <input
            name="slotIntervalMinutes"
            type="number"
            min={5}
            max={120}
            step={5}
            defaultValue={business.slotIntervalMinutes}
            className="input"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
          {t(locale, "settings.bookingEnabled")}
          <input type="checkbox" name="bookingEnabled" defaultChecked={business.bookingEnabled} className="size-4" />
        </label>
        <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
          {t(locale, "settings.queueEnabled")}
          <input type="checkbox" name="queueEnabled" defaultChecked={business.queueEnabled} className="size-4" />
        </label>
      </div>

      <div>
        <SubmitButton>{t(locale, "common.save")}</SubmitButton>
      </div>
    </form>
  );
}

export function InviteForm({ locale }: { locale: Locale }) {
  const [state, action] = useActionState<SettingsResult, FormData>(inviteTeamMemberAction, {});
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
      <div className="field">
        <label className="label">{t(locale, "common.email")}</label>
        <input name="email" type="email" required className="input" placeholder="name@business.com" />
      </div>
      <div className="field">
        <label className="label">{t(locale, "common.status")}</label>
        <select name="role" className="select">
          <option value="staff">{locale === "ar" ? "موظف" : "Staff"}</option>
          <option value="manager">{locale === "ar" ? "مدير" : "Manager"}</option>
        </select>
      </div>
      <SubmitButton className="btn btn-secondary">{t(locale, "common.add")}</SubmitButton>
      {state.error ? (
        <div className="sm:col-span-3">
          <Feedback state={state} locale={locale} />
        </div>
      ) : null}
      {state.ok ? (
        <div className="alert alert-success sm:col-span-3">
          {locale === "ar" ? "تمت إضافة العضو." : "Team member added."}
        </div>
      ) : null}
    </form>
  );
}

/* ------------------------------- Password -------------------------------- */

export function ChangePasswordForm({ locale }: { locale: Locale }) {
  const [state, action] = useActionState<AuthState, FormData>(changePasswordAction, {});
  return (
    <form action={action} className="grid gap-3">
      {state.error ? (
        <div className="alert alert-error">
          {state.error === "weak"
            ? t(locale, "auth.error.weak")
            : state.error === "mismatch"
              ? t(locale, "auth.error.mismatch")
              : t(locale, "auth.error.invalid")}
        </div>
      ) : null}
      {state.ok ? <div className="alert alert-success">{locale === "ar" ? "تم تحديث كلمة المرور." : "Password updated."}</div> : null}
      <div className="field">
        <label className="label">{locale === "ar" ? "كلمة المرور الحالية" : "Current password"}</label>
        <input name="current" type="password" required autoComplete="current-password" className="input" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field">
          <label className="label">{locale === "ar" ? "كلمة مرور جديدة" : "New password"}</label>
          <input name="password" type="password" minLength={10} required autoComplete="new-password" className="input" />
        </div>
        <div className="field">
          <label className="label">{t(locale, "auth.field.confirm")}</label>
          <input name="confirm" type="password" minLength={10} required autoComplete="new-password" className="input" />
        </div>
      </div>
      <SubmitButton className="btn btn-secondary">{t(locale, "common.save")}</SubmitButton>
    </form>
  );
}

/* --------------------------------- Billing ------------------------------- */

export function PaymentForm({
  locale,
  plans,
  currency,
}: {
  locale: Locale;
  plans: { id: string; name: string; priceMonthly: string; priceYearly: string }[];
  currency: string;
}) {
  const [state, action] = useActionState<BillingResult, FormData>(submitPaymentAction, {});
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const selected = plans.find((plan) => plan.id === planId);
  const amount = interval === "monthly" ? selected?.priceMonthly : selected?.priceYearly;

  return (
    <form action={action} className="grid gap-3">
      <Feedback state={state} locale={locale} />
      {state.ok ? <div className="alert alert-success">{t(locale, "billing.submitted")}</div> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="field">
          <label className="label">{t(locale, "billing.choosePlan")}</label>
          <select name="planId" className="select" value={planId} onChange={(event) => setPlanId(event.target.value)}>
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name} · {Number(plan.priceMonthly).toLocaleString("en-US")} {currency}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label">{t(locale, "billing.method")}</label>
          <select name="interval" className="select" value={interval} onChange={(event) => setInterval(event.target.value as "monthly" | "yearly")}>
            <option value="monthly">{t(locale, "billing.interval.monthly")}</option>
            <option value="yearly">{t(locale, "billing.interval.yearly")}</option>
          </select>
        </div>
      </div>
      <div className="field">
        <label className="label">{t(locale, "billing.method")}</label>
        <select name="method" className="select">
          <option value="instapay">{t(locale, "billing.method.instapay")}</option>
          <option value="wallet">{t(locale, "billing.method.wallet")}</option>
          <option value="bank">{t(locale, "billing.method.bank")}</option>
        </select>
      </div>
      <div className="field">
        <label className="label">{t(locale, "billing.reference")}</label>
        <input name="reference" required minLength={4} className="input" dir="ltr" />
        <span className="hint">{t(locale, "billing.referenceHint")}</span>
      </div>
      <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-sm">
        <span className="muted">{t(locale, "common.total")}</span>
        <span className="font-semibold tabular-nums">
          {Number(amount ?? 0).toLocaleString("en-US")} {currency}
        </span>
      </div>
      <SubmitButton>{t(locale, "billing.submit")}</SubmitButton>
    </form>
  );
}

/* ---------------------------------- Admin -------------------------------- */

export function PlanDialog({
  locale,
  plan,
}: {
  locale: Locale;
  plan?: {
    id: string;
    code: string;
    name: string;
    nameAr: string | null;
    description: string | null;
    priceMonthly: string;
    priceYearly: string;
    currency: string;
    maxBranches: number;
    maxStaff: number;
    features: string[];
    isActive: boolean;
  };
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<AdminResult, FormData>(savePlanAction, {});
  return (
    <>
      <button type="button" className={plan ? "btn btn-ghost btn-sm" : "btn btn-primary"} onClick={() => setOpen(true)}>
        {plan ? <Pencil size={13} /> : <Plus size={16} />}
        {plan ? "" : locale === "ar" ? "باقة جديدة" : "New plan"}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "admin.plan.name")}>
        <Feedback state={state} locale={locale} />
        {state.ok ? <div className="alert alert-success mb-3">{t(locale, "admin.plan.saved")}</div> : null}
        <form action={action} className="grid gap-3">
          <input type="hidden" name="id" value={plan?.id ?? ""} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "admin.plan.name")}</label>
              <input name="name" required defaultValue={plan?.name} className="input" />
            </div>
            <div className="field">
              <label className="label">{locale === "ar" ? "الاسم بالعربية" : "Arabic name"}</label>
              <input name="nameAr" defaultValue={plan?.nameAr ?? ""} className="input" dir="rtl" />
            </div>
          </div>
          <div className="field">
            <label className="label">Code</label>
            <input name="code" required defaultValue={plan?.code ?? ""} className="input" dir="ltr" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="field">
              <label className="label">{t(locale, "admin.plan.monthly")}</label>
              <input name="priceMonthly" type="number" min={0} step="0.01" defaultValue={plan?.priceMonthly ?? "0"} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "admin.plan.yearly")}</label>
              <input name="priceYearly" type="number" min={0} step="0.01" defaultValue={plan?.priceYearly ?? "0"} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "settings.currency")}</label>
              <select name="currency" defaultValue={plan?.currency ?? "EGP"} className="select">
                {CURRENCIES.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <label className="label">{t(locale, "admin.plan.branches")}</label>
              <input name="maxBranches" type="number" min={1} defaultValue={plan?.maxBranches ?? 1} className="input" />
            </div>
            <div className="field">
              <label className="label">{t(locale, "admin.plan.staff")}</label>
              <input name="maxStaff" type="number" min={1} defaultValue={plan?.maxStaff ?? 3} className="input" />
            </div>
          </div>
          <div className="field">
            <label className="label">{t(locale, "admin.plan.features")}</label>
            <textarea name="features" rows={4} defaultValue={(plan?.features ?? []).join("\n")} className="textarea" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="isActive" defaultChecked={plan?.isActive ?? true} className="size-4" />
            {t(locale, "common.active")}
          </label>
          <SubmitButton>{t(locale, "common.save")}</SubmitButton>
        </form>
      </Dialog>
    </>
  );
}

export function PlatformSettingsForm({
  locale,
  paymentInstructions,
  supportEmail,
  signupEnabled,
}: {
  locale: Locale;
  paymentInstructions: string;
  supportEmail: string;
  signupEnabled: boolean;
}) {
  const [state, action] = useActionState<AdminResult, FormData>(savePlatformSettingsAction, {});
  return (
    <form action={action} className="grid gap-3">
      <Feedback state={state} locale={locale} />
      {state.ok ? <div className="alert alert-success">{t(locale, "admin.settings.saved")}</div> : null}
      <div className="field">
        <label className="label">{t(locale, "admin.settings.payment")}</label>
        <textarea name="paymentInstructions" rows={4} defaultValue={paymentInstructions} className="textarea" />
      </div>
      <div className="field">
        <label className="label">{t(locale, "admin.settings.support")}</label>
        <input name="supportEmail" type="email" defaultValue={supportEmail} className="input" />
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
        {locale === "ar" ? "السماح بتسجيل أنشطة جديدة" : "Allow new business sign-ups"}
        <input type="checkbox" name="signupEnabled" defaultChecked={signupEnabled} className="size-4" />
      </label>
      <SubmitButton>{t(locale, "common.save")}</SubmitButton>
    </form>
  );
}

export function ActionForm({
  action,
  children,
  className = "",
  hidden,
}: {
  action: (formData: FormData) => Promise<void>;
  children: ReactNode;
  className?: string;
  hidden?: Record<string, string>;
}) {
  return (
    <form action={action} className={className}>
      {Object.entries(hidden ?? {}).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      {children}
    </form>
  );
}

export { deleteBranchAction, deleteServiceAction, deleteStaffAction };
