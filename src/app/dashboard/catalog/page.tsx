import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches, services, staff, staffServices } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatMoney } from "@/lib/format";
import { Avatar, Card, EmptyState, PageHeader, SectionHeader } from "@/components/ui";
import {
  BranchDialog,
  DeleteButton,
  ServiceDialog,
  StaffDialog,
  deleteServiceAction,
  deleteStaffAction,
} from "@/components/crud-forms";

export const metadata = { title: "Services & staff" };

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireAuthContext("/dashboard/catalog");
  const params = await searchParams;
  // `?new=service` opens the create dialog on load: a link an onboarding email or a
  // test can use, instead of "scroll up and press the button".
  const openService = (Array.isArray(params.new) ? params.new[0] : params.new) === "service";
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [serviceRows, staffRows, branchRows, assignments] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.businessId, ctx.business.id), eq(services.isActive, true)))
      .orderBy(asc(services.name)),
    db
      .select()
      .from(staff)
      .where(and(eq(staff.businessId, ctx.business.id), eq(staff.isActive, true)))
      .orderBy(asc(staff.name)),
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.businessId, ctx.business.id), eq(branches.isActive, true))),
    db
      .select({ staffId: staffServices.staffId, serviceId: staffServices.serviceId })
      .from(staffServices),
  ]);

  const servicesForStaff = serviceRows.map((service) => ({ id: service.id, name: service.name }));
  const readOnly = ctx.membership.role === "staff";
  const staffLimit = ctx.plan?.maxStaff ?? 3;

  return (
    <div>
      <PageHeader title={t("catalog.title")} subtitle={`${serviceRows.length} ${t("catalog.services")} · ${staffRows.length}/${staffLimit} ${t("catalog.staff")}`} />

      <div className="grid gap-6">
        <section>
          <SectionHeader
            title={t("catalog.services")}
            action={readOnly ? undefined : <ServiceDialog locale={locale} defaultOpen={openService} />}
          />
          {serviceRows.length === 0 ? (
            <Card>
              <EmptyState title={t("catalog.empty")} />
            </Card>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("common.name")}</th>
                    <th>{t("common.duration")}</th>
                    <th>{t("common.price")}</th>
                    <th>{locale === "ar" ? "الفئة" : "Category"}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {serviceRows.map((service) => (
                    <tr key={service.id}>
                      <td>
                        <div className="font-medium">{service.name}</div>
                        {service.nameAr ? <div className="text-xs muted">{service.nameAr}</div> : null}
                      </td>
                      <td className="tabular-nums">
                        {service.durationMinutes} {t("common.minutes")}
                        {service.bufferMinutes > 0 ? (
                          <span className="text-xs muted"> +{service.bufferMinutes}</span>
                        ) : null}
                      </td>
                      <td className="tabular-nums">{formatMoney(service.price, ctx.business.currency, locale)}</td>
                      <td className="text-xs muted">{service.category ?? "—"}</td>
                      <td>
                        {readOnly ? null : (
                          <div className="flex items-center justify-end gap-1">
                            <ServiceDialog
                              locale={locale}
                              service={{
                                id: service.id,
                                name: service.name,
                                nameAr: service.nameAr,
                                durationMinutes: service.durationMinutes,
                                bufferMinutes: service.bufferMinutes,
                                price: service.price,
                                category: service.category,
                                description: service.description,
                              }}
                            />
                            <DeleteButton
                              action={deleteServiceAction}
                              id={service.id}
                              confirmText={t("catalog.deleteConfirm")}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <SectionHeader
            title={t("catalog.staff")}
            subtitle={ctx.plan ? `${ctx.plan.name} · ${staffLimit}` : undefined}
            action={readOnly ? undefined : <StaffDialog locale={locale} branches={branchRows} services={servicesForStaff} />}
          />
          {staffRows.length === 0 ? (
            <Card>
              <EmptyState title={t("common.noResults")} />
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {staffRows.map((member) => {
                const memberServices = assignments
                  .filter((row) => row.staffId === member.id)
                  .map((row) => row.serviceId);
                return (
                  <Card key={member.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <Avatar name={member.name} color={member.color} />
                        <div>
                          <div className="font-semibold">{member.name}</div>
                          <div className="text-xs muted">{member.title ?? t("common.staff")}</div>
                        </div>
                      </div>
                      {readOnly ? null : (
                        <div className="flex items-center gap-1">
                          <StaffDialog
                            locale={locale}
                            member={{
                              id: member.id,
                              name: member.name,
                              title: member.title,
                              phone: member.phone,
                              email: member.email,
                              branchId: member.branchId,
                              color: member.color,
                              commissionPercent: member.commissionPercent,
                              serviceIds: memberServices,
                            }}
                            branches={branchRows}
                            services={servicesForStaff}
                          />
                          <DeleteButton action={deleteStaffAction} id={member.id} confirmText={t("catalog.deleteConfirm")} />
                        </div>
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1">
                      {memberServices.length === 0 ? (
                        <span className="badge">{t("common.noResults")}</span>
                      ) : (
                        memberServices.slice(0, 5).map((serviceId) => {
                          const service = serviceRows.find((row) => row.id === serviceId);
                          return service ? (
                            <span key={serviceId} className="badge">
                              {service.name}
                            </span>
                          ) : null;
                        })
                      )}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-2 text-xs muted">
                      <span>
                        {branchRows.find((branch) => branch.id === member.branchId)?.name ?? t("common.all")}
                      </span>
                      <span>{member.commissionPercent}%</span>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {branchRows.length === 0 ? (
          <Card>
            <EmptyState
              title={locale === "ar" ? "أضف فرعًا أولًا" : "Add a branch first"}
              hint={locale === "ar" ? "الخدمات والموظفون مرتبطون بالفروع." : "Services and staff live inside branches."}
              action={<BranchDialog locale={locale} />}
            />
          </Card>
        ) : null}
      </div>
    </div>
  );
}
