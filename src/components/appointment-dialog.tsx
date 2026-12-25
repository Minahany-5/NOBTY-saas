"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Dialog } from "./ui-client";
import { BookingWizard } from "./booking-wizard";
import { t, type Locale } from "@/lib/i18n";

export function AppointmentDialog({
  locale,
  currency,
  services,
  staff,
  branches,
  customers,
  defaultBranchId,
  triggerLabel,
  today,
  defaultOpen = false,
}: {
  locale: Locale;
  currency: string;
  services: { id: string; name: string; nameAr: string | null; price: string; durationMinutes: number }[];
  staff: { id: string; name: string; color: string; serviceIds: string[] }[];
  branches: { id: string; name: string }[];
  customers: { id: string; name: string; phone: string }[];
  defaultBranchId?: string;
  triggerLabel?: string;
  today: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        <Plus size={16} />
        {triggerLabel ?? t(locale, "appointments.new")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t(locale, "appointments.new")} width="max-w-2xl">
        {open ? (
          <BookingWizard
            mode="dashboard"
            slug=""
            locale={locale}
            currency={currency}
            services={services}
            staff={staff}
            branches={branches}
            customers={customers}
            defaultBranchId={defaultBranchId}
            today={today}
          />
        ) : null}
      </Dialog>
    </>
  );
}
