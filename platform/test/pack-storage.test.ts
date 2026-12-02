// The storage a software pack gives (the Files app): its own figure from Admin → Pricing, else the first value for its id, else 2 GB; the catalog accepts the figure.
import { describe, expect, it } from "vitest";
import { CatalogSchema } from "../src/billing/catalog.js";
import { DEFAULT_PACK_STORAGE_MB, SEED_PACKS, SOFTWARE, packApps, packStorageMb } from "../src/billing/packs.js";
import { SEED_PRICES } from "../src/billing/catalog.seed.js";

describe("pack storage", () => {
  it("uses the pack's own figure, then the first value for its id, then 2 GB", () => {
    expect(packStorageMb("business", { storageMb: 20_480 })).toBe(20_480);
    expect(packStorageMb("business", {})).toBe(10_240);
    expect(packStorageMb("starter", {})).toBe(2048);
    expect(packStorageMb("pro", {})).toBe(51_200);
    expect(packStorageMb("my_own_pack", {})).toBe(2048);
    expect(Object.keys(DEFAULT_PACK_STORAGE_MB)).toEqual(["starter", "business", "pro"]);
  });
  it("starts bigger the higher the pack, and every pack includes the free Files software", () => {
    const mb = (id: string) => packStorageMb(id, SEED_PACKS[id]!);
    expect(mb("starter")).toBeLessThan(mb("business"));
    expect(mb("business")).toBeLessThan(mb("pro"));
    for (const p of Object.values(SEED_PACKS)) expect(packApps(p)).toContain("files");
    expect(SOFTWARE.find((s) => s.id === "files")).toMatchObject({ free: true, apps: ["files"] });
    expect(SEED_PRICES.files?.full?.priceMonthPaisa).toBeGreaterThan(0);
  });
  it("lets a catalog keep a storage figure on a pack, and a catalog saved without one is still valid", () => {
    const pack = { ...SEED_PACKS.business! };
    const base = { version: 1, periods: [1], business: { freeSeats: 2, seatAddon: { priceMonthPaisa: 0, priceYearPaisa: 0 }, storageAddon: { unitMb: 1024, priceMonthPaisa: 10_000, priceYearPaisa: 100_000 }, paidFeatures: [] }, apps: {}, addons: [] };
    expect(CatalogSchema.safeParse({ ...base, packs: { business: { ...pack, storageMb: 4096 } } }).success).toBe(true);
    expect(CatalogSchema.safeParse({ ...base, packs: { business: { ...pack, storageMb: undefined } } }).success).toBe(true);
    expect(CatalogSchema.safeParse({ ...base, packs: { business: { ...pack, storageMb: -5 } } }).success).toBe(false);
  });
});
