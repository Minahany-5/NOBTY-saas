"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Hourglass, Megaphone, Play, RefreshCw, UserX, X } from "lucide-react";
import {
  callNextAction,
  clearQueueAction,
  completeQueueAction,
  queueNoShowAction,
  removeQueueAction,
  startServiceAction,
} from "@/actions/queue";
import type { Locale } from "@/lib/i18n";
import { RotateCcw, Undo2 } from "lucide-react";
import { SubmitButton } from "./ui-client";
import {
  recallQueueAction,
  reopenQueueAction,
  requeueQueueAction,
  setTicketPriceAction,
} from "@/actions/queue";

export type ClosedRow = {
  id: string;
  ticketNumber: number;
  status: string;
  completedAt: string | null;
  price: number | null;
  customerName: string;
  serviceName: string | null;
  requeued: boolean;
};

export type QueueRow = {
  id: string;
  ticketNumber: number;
  status: string;
  position: number;
  estimatedWaitMinutes: number;
  /** Amount charged for the walk-in; null until a service was picked. */
  price: number | null;
  customerName: string;
  customerPhone: string;
  serviceName: string | null;
  staffName: string | null;
  joinedAt: string;
};

const COLUMNS: { key: string; labelEn: string; labelAr: string; tone: string }[] = [
  { key: "waiting", labelEn: "Waiting", labelAr: "بالانتظار", tone: "badge-amber" },
  { key: "called", labelEn: "Called", labelAr: "تم النداء", tone: "badge-brand" },
  { key: "serving", labelEn: "In service", labelAr: "قيد الخدمة", tone: "badge-green" },
];

export function QueueBoard({
  rows,
  closed,
  locale,
  branchId,
}: {
  rows: QueueRow[];
  closed: ClosedRow[];
  locale: Locale;
  branchId?: string;
}) {
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 8000);
    return () => clearInterval(timer);
  }, [router]);

  const label = (row: (typeof COLUMNS)[number]) => (locale === "ar" ? row.labelAr : row.labelEn);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs muted">
          <span className="inline-flex size-2 animate-pulse rounded-full bg-emerald-500" />
          {locale === "ar" ? "يتحدّث تلقائيًا كل ٨ ثوانٍ" : "Auto-refreshing every 8s"}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setRefreshing(true);
              router.refresh();
              setTimeout(() => setRefreshing(false), 700);
            }}
          >
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
            {locale === "ar" ? "تحديث" : "Refresh"}
          </button>
          <form action={callNextAction}>
            {branchId ? <input type="hidden" name="branchId" value={branchId} /> : null}
            <SubmitButton className="btn btn-primary btn-sm">
              <Megaphone size={14} />
              {locale === "ar" ? "نادِ التالي" : "Call next"}
            </SubmitButton>
          </form>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {COLUMNS.map((column) => {
          const items = rows.filter((row) => row.status === column.key);
          return (
            <section key={column.key} className="card p-3">
              <header className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{label(column)}</h3>
                <span className={`badge ${column.tone}`}>{items.length}</span>
              </header>
              <div className="grid gap-2">
                {items.length === 0 ? (
                  <p className="py-6 text-center text-xs muted">
                    {locale === "ar" ? "لا أحد هنا" : "Nobody here"}
                  </p>
                ) : null}
                {items.map((row) => (
                  <article key={row.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
                            #{row.ticketNumber}
                          </span>
                          <span className="truncate text-sm font-medium">{row.customerName}</span>
                        </div>
                        <div className="mt-1 truncate text-xs muted">
                          {[row.serviceName, row.staffName].filter(Boolean).join(" · ") || row.customerPhone}
                        </div>
                        {column.key === "waiting" ? (
                          <div className="mt-1 flex items-center gap-1 text-[11px] muted">
                            <Hourglass size={11} /> ~{row.estimatedWaitMinutes} {locale === "ar" ? "دقيقة" : "min"}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {column.key !== "done" ? (
                      <form action={setTicketPriceAction} className="mt-2 flex items-center gap-1">
                        <input type="hidden" name="id" value={row.id} />
                        <label className="sr-only" htmlFor={`price-${row.id}`}>
                          {locale === "ar" ? "المبلغ" : "Amount"}
                        </label>
                        <input
                          id={`price-${row.id}`}
                          name="price"
                          type="number"
                          step="0.01"
                          min="0"
                          defaultValue={row.price ?? ""}
                          placeholder={locale === "ar" ? "المبلغ" : "Amount"}
                          className="input h-8 w-24 py-1 text-xs"
                        />
                        <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                          {locale === "ar" ? "حفظ" : "Save"}
                        </SubmitButton>
                      </form>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-1">
                      {column.key === "waiting" ? (
                        <form action={callNextAction}>
                          {branchId ? <input type="hidden" name="branchId" value={branchId} /> : null}
                          <SubmitButton className="btn btn-secondary btn-sm">
                            <Megaphone size={12} />
                            {locale === "ar" ? "نادِ" : "Call"}
                          </SubmitButton>
                        </form>
                      ) : null}
                      {column.key === "called" ? (
                        <form action={startServiceAction}>
                          <input type="hidden" name="id" value={row.id} />
                          {/* what this screen saw; the server refuses if it moved on */}
                          <input type="hidden" name="expected" value={row.status} />
                          <SubmitButton className="btn btn-secondary btn-sm">
                            <Play size={12} />
                            {locale === "ar" ? "ابدأ" : "Start"}
                          </SubmitButton>
                        </form>
                      ) : null}
                      {column.key === "called" || column.key === "serving" ? (
                        <form action={recallQueueAction}>
                          <input type="hidden" name="id" value={row.id} />
                          <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                            <Megaphone size={12} />
                            {locale === "ar" ? "نادِ تاني" : "Recall"}
                          </SubmitButton>
                        </form>
                      ) : null}
                      {column.key === "serving" ? (
                        <form action={completeQueueAction}>
                          <input type="hidden" name="id" value={row.id} />
                          <input type="hidden" name="expected" value={row.status} />
                          <SubmitButton className="btn btn-primary btn-sm">
                            {locale === "ar" ? "إنهاء" : "Complete"}
                          </SubmitButton>
                        </form>
                      ) : null}
                      <form action={queueNoShowAction}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="expected" value={row.status} />
                        <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                          <UserX size={12} />
                          {locale === "ar" ? "لم يحضر" : "No-show"}
                        </SubmitButton>
                      </form>
                      <form action={removeQueueAction}>
                        <input type="hidden" name="id" value={row.id} />
                        <input type="hidden" name="expected" value={row.status} />
                        <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                          <X size={12} />
                          {locale === "ar" ? "إزالة" : "Remove"}
                        </SubmitButton>
                      </form>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {closed.length > 0 ? (
        <section className="card p-3">
          <header className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">{locale === "ar" ? "مقفولة اليوم" : "Closed today"}</h3>
            <span className="badge">{closed.length}</span>
          </header>
          <p className="mb-2 text-[11px] muted">
            {locale === "ar"
              ? "لو حد اتقفل بالغلط، ارجّعه خلال ٢٠ دقيقة. أي تصحيح بيتسجل في السجل."
              : "Closed by mistake? Undo it within 20 minutes. Every correction is recorded."}
          </p>
          <div className="grid gap-2">
            {closed.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="rounded-md bg-[var(--surface)] px-1.5 py-0.5 text-xs font-bold tabular-nums">
                      #{row.ticketNumber}
                    </span>
                    <span className="truncate font-medium">{row.customerName}</span>
                    <span className="badge text-[10px]">
                      {row.status === "done" ? (locale === "ar" ? "تم" : "Done") : row.status === "no_show" ? (locale === "ar" ? "لم يحضر" : "No-show") : locale === "ar" ? "ملغي" : "Cancelled"}
                    </span>
                    {row.requeued ? <span className="badge badge-amber text-[10px]">{locale === "ar" ? "معاد" : "Requeued"}</span> : null}
                  </div>
                  <div className="truncate text-[11px] muted">{row.serviceName ?? ""}</div>
                </div>
                <div className="flex flex-wrap gap-1">
                  <form action={reopenQueueAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="reason" value="mistake" />
                    <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                      <Undo2 size={12} />
                      {locale === "ar" ? "تراجع" : "Undo"}
                    </SubmitButton>
                  </form>
                  {row.status !== "done" ? (
                    <form action={requeueQueueAction}>
                      <input type="hidden" name="id" value={row.id} />
                      <input type="hidden" name="reason" value={row.status === "no_show" ? "customer_arrived_late" : "other"} />
                      <SubmitButton className="btn btn-secondary btn-sm" pendingLabel="…">
                        <RotateCcw size={12} />
                        {locale === "ar" ? "رجّعه للطابور" : "Requeue"}
                      </SubmitButton>
                    </form>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {rows.length > 0 ? (
        <form action={clearQueueAction} className="justify-self-end">
          <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
            {locale === "ar" ? "مسح قائمة الانتظار" : "Clear the waiting list"}
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
