// How much file storage a business may use (the Files app), from the existing apps and packs billing.
// Where it fits: apps/files/backend/files.service.ts asks storageOf() before every upload and for the usage bar on the Files page.
// How it works (all in MB): the base is the larger of (a) the Files edition's storage_mb (free 100, paid 2,048; a staff gift or grant of the limit raises it) and
// (b) what the business's current pack gives (Pack.storageMb, set in Admin → Pricing: Starter 2 GB, Business 10 GB, Pro 50 GB). Each running "extra storage" add-on
// (the business-level add-on) adds its unit (1,024 MB by default) times its quantity. A business still on the old plans gets 100 MB, or 1 GB on a paid plan.
// Rules: read only. Never lowers anything. null never comes back: storage always has a number, so an upload is always checked.

import type { FastifyBaseLogger } from "fastify";
import type { Entitlements } from "../core/context.js";
import type { Db } from "../db/client.js";
import { SettingsService } from "../settings/service.js";
import { CATALOG_SETTING, withNewApps } from "./catalog.js";
import { currentPackOf } from "./current-pack.js";
import { packStorageMb } from "./packs.js";

export const FREE_STORAGE_MB = 100;
export const PAID_PLAN_STORAGE_MB = 1024;

export interface Storage { quotaMb: number; baseMb: number; packMb: number; packName: string | null; addonMb: number }

const stores = new WeakMap<object, SettingsService>();
const storeFor = (db: Db, log: FastifyBaseLogger) => { let s = stores.get(db); if (!s) { s = new SettingsService(db as never, log); stores.set(db, s); } return s; };

export async function storageOf(db: Db, log: FastifyBaseLogger, tenantId: string, ent: Pick<Entitlements, "mode" | "limit">, now: Date = new Date()): Promise<Storage> {
  if (ent.mode !== "apps") {
    const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { plan: { select: { price: true } } } });
    const baseMb = (t?.plan?.price ?? 0) > 0 ? PAID_PLAN_STORAGE_MB : FREE_STORAGE_MB;
    return { quotaMb: baseMb, baseMb, packMb: 0, packName: null, addonMb: 0 };
  }
  const catalog = withNewApps(await storeFor(db, log).get(CATALOG_SETTING));
  const edition = ent.limit("files", "storage_mb");
  const baseMb = edition ?? FREE_STORAGE_MB;
  const pack = await currentPackOf(db, tenantId, now);
  const def = pack ? catalog.packs?.[pack.packId] : undefined;
  const packMb = pack && def ? packStorageMb(pack.packId, def) : 0;
  const unit = catalog.business.storageAddon.unitMb;
  const addons = await db.addonSubscription.findMany({ where: { tenantId, appId: "", addonKey: "storage", qty: { gt: 0 }, currentPeriodEnd: { gt: now } } });
  const addonMb = addons.reduce((s, a) => s + a.qty * unit, 0);
  return { quotaMb: Math.max(baseMb, packMb) + addonMb, baseMb, packMb, packName: def?.name.en ?? null, addonMb };
}
