import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return <div className={`card ${padded ? "card-pad" : ""} ${className}`}>{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SectionHeader({
  title,
  action,
  subtitle,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div>
        <h2 className="section-title">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Kpi({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="kpi">
      <div className="flex items-center justify-between gap-2">
        <span className="kpi-label">{label}</span>
        {icon ? <span style={{ color: "var(--brand)" }}>{icon}</span> : null}
      </div>
      <span className="kpi-value">{value}</span>
      {hint ? <span className="text-xs muted">{hint}</span> : null}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="text-sm font-medium" style={{ color: "var(--fg)" }}>
        {title}
      </div>
      {hint ? <div className="text-xs">{hint}</div> : null}
      {action}
    </div>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: ReactNode }) {
  const cls = tone === "error" ? "alert-error" : tone === "success" ? "alert-success" : "";
  return <div className={`alert ${cls}`}>{children}</div>;
}

export function Avatar({ name, color }: { name: string; color?: string | null }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  return (
    <span
      className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
      style={{ backgroundColor: color ?? "var(--brand)" }}
    >
      {initials}
    </span>
  );
}

export function StatRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-2 text-sm last:border-0">
      <span className="muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  confirmed: "badge-green",
  completed: "badge-brand",
  pending: "badge-amber",
  cancelled: "badge-red",
  no_show: "badge-red",
  waiting: "badge-amber",
  called: "badge-brand",
  serving: "badge-green",
  done: "badge",
  active: "badge-green",
  approved: "badge-green",
  rejected: "badge-red",
  sent: "badge-green",
  queued: "badge-amber",
  failed: "badge-red",
  skipped: "badge",
  trialing: "badge-amber",
  past_due: "badge-red",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <span className={`badge ${STATUS_TONE[status] ?? ""}`}>{label ?? status.replace(/_/g, " ")}</span>;
}
