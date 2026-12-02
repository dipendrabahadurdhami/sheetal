// The software pack a business is on now (Starter, Business or Pro), worked out from its paid invoices and running subscriptions.
// Where it fits: the Plans page (business/backend/src/modules/marketplace/routes.ts) shows it, and the Files app (platform/src/billing/storage.ts) reads it for the
// storage a pack gives. Moved here from the marketplace routes so both ask the same question the same way.
// How it works: the pack of the latest paid pack invoice, while that pack's apps still have a paid period running (renewals are ordinary app invoices, so the
// period comes from the subscriptions, not from the first invoice). Null when the business never bought a pack or its pack has run out.
// Rules: read only. A business that is not on app subscriptions has no pack (the callers check that).

import type { Db } from "../db/client.js";

export interface CurrentPack { packId: string; months: number; periodEnd: Date }

export async function currentPackOf(db: Db, tenantId: string, now: Date = new Date()): Promise<CurrentPack | null> {
  const inv = await db.invoice.findFirst({
    where: { tenantId, kind: "subscription", status: "paid", lines: { some: { description: { path: ["packId"], not: "null" } } } },
    orderBy: { paidAt: "desc" }, include: { lines: { orderBy: { sort: "asc" } } },
  });
  const d = (inv?.lines[0]?.description ?? {}) as { packId?: string; periodMonths?: number };
  if (!inv || !d.packId) return null;
  const apps = inv.lines.map((l) => l.appId).filter((x): x is string => !!x);
  const subs = await db.subscription.findMany({ where: { tenantId, appId: { in: apps }, uninstalledAt: null, currentPeriodEnd: { gt: now }, periodMonths: { not: null } } });
  if (!subs.length) return null;
  const periodEnd = subs.reduce((m, s) => (s.currentPeriodEnd! > m ? s.currentPeriodEnd! : m), subs[0]!.currentPeriodEnd!);
  return { packId: d.packId, months: subs[0]!.periodMonths ?? d.periodMonths ?? inv.months, periodEnd };
}
