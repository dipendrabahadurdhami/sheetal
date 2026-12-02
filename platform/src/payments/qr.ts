// How a visitor pays a business on the website: the business's own Fonepay QR when it collects its own money, else Sheetal's.
// Where it fits: the public reserve and invest addresses (apps/projects and apps/investments backend public.routes.ts) use it; the stay booking has its own copy.
// Rules: pure; reads only the business's saved settings. Each online way is off until the business switches it on in its own screen.

export const SHEETAL_QR = { qr: "/pay/fonepay-qr.png", name: "SHETAL REAL ESTATE PVT LTD", detail: "Terminal 2222410020190905 · NMB Bank, Budhanilkantha" };

/** Who the visitor pays and how: the business's own Fonepay QR when it collects its own money, else Sheetal's. */
export function payTo(settings: unknown, businessName: string) {
  const p = (settings as { payments?: { mode?: string; own?: { fonepay?: { on?: boolean; qr?: string; merchant?: string } } } } | null)?.payments;
  const f = p?.mode === "own" ? p.own?.fonepay : undefined;
  if (f?.on && typeof f.qr === "string" && f.qr.trim()) return { qr: f.qr.trim(), name: businessName, detail: typeof f.merchant === "string" ? f.merchant.trim() : "" };
  return SHEETAL_QR;
}

/** One online switch stored in the business settings under `key` ({ on, ...numbers }); missing = off. */
export function onlineSwitch(settings: unknown, key: "onlineReserve" | "onlineInvest"): { on: boolean; token: number; min: number } {
  const v = (settings as Record<string, { on?: boolean; token?: number; min?: number } | undefined> | null)?.[key];
  return { on: v?.on === true, token: Math.max(0, Math.round(Number(v?.token) || 0)), min: Math.max(0, Math.round(Number(v?.min) || 0)) };
}

/** The permissions that may change a business's settings (the same list the stay booking switch uses). */
export const SETTINGS_PERMS = "workspace.settings.update+workspace.profile.update+workspace.branding.update+workspace.branch.create+workspace.branch.update+workspace.branch.delete";
