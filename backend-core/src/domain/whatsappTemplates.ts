// Paid WhatsApp template messages from a business's own number: payment alerts to chosen numbers and a message to a lead.
// Where it fits: the website's payment and enquiry routes, the Inbox button and Business -> Channels (settings).
// How it works: the business writes the template in its own Meta account, waits for approval, and enters its name here. Sheetal
// sends it through the business's connected number with two words filled in; Meta bills the business, not Sheetal.
// Templates: payment alert body "... {{1}} ... {{2}} ..." = what was paid, who paid. Lead message = person's name, business name.
// Rules: off until the business turns it on; at most 6 alert numbers; a failed message never fails the payment or the enquiry.

import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Fetch } from "../lib/payments.js";

const GRAPH = "https://graph.facebook.com/v21.0";
const Name = z.string().trim().regex(/^[a-z0-9_]*$/, "Use the template's name exactly as in Meta: small letters, numbers and _.").max(120);
const Lang = z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "Language code like en or en_US.");

export const WhatsAppMessages = z.object({
  alerts: z.boolean().default(false),
  numbers: z.array(z.string().trim().regex(/^\+?[\d -]{7,20}$/, "Write each number with digits only.")).max(6, "Up to 6 numbers.").default([]),
  alertTemplate: Name.default(""),
  leadTemplate: Name.default(""),
  autoLead: z.boolean().default(false),
  lang: Lang.default("en"),
});
export type WhatsAppMessages = z.infer<typeof WhatsAppMessages>;

export const whatsAppIn = (settings: unknown): WhatsAppMessages => {
  const r = WhatsAppMessages.safeParse((settings as { whatsappMessages?: unknown } | null)?.whatsappMessages ?? {});
  return r.success ? r.data : WhatsAppMessages.parse({});
};

/** Digits for Meta; a 10-digit Nepali mobile gets 977 in front. */
export const waNumber = (phone: string) => {
  const d = phone.replace(/\D/g, "").replace(/^00/, "");
  return /^9\d{9}$/.test(d) ? `977${d}` : d;
};

type Vault = { open(sealed: string): string };
type Sender = { externalId: string; token: string };

/** The business's connected WhatsApp number, or null. */
export async function whatsAppNumber(db: PrismaClient, vault: Vault, tenantId: string): Promise<Sender | null> {
  const a = await db.channelAccount.findFirst({ where: { tenantId, kind: "whatsapp", active: true } });
  return a ? { externalId: a.externalId, token: vault.open(a.accessToken) } : null;
}

export async function sendTemplate(from: Sender, to: string, template: string, lang: string, words: string[], fetcher: Fetch = fetch) {
  const res = await fetcher(`${GRAPH}/${from.externalId}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${from.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: waNumber(to), type: "template", template: { name: template, language: { code: lang }, components: [{ type: "body", parameters: words.map((w) => ({ type: "text", text: w.replace(/\s+/g, " ").slice(0, 200) || "-" })) }] } }),
  });
  if (!res.ok) {
    const e = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(e?.error?.message ?? `Meta answered ${res.status}`);
  }
}

const load = async (db: PrismaClient, tenantId: string) => {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true, settings: true } });
  return t && { name: t.name, s: whatsAppIn(t.settings) };
};

/** Tells the chosen numbers about a payment screenshot. */
export async function whatsAppPaymentAlert(db: PrismaClient, vault: Vault, tenantId: string, what: string, who: string, fetcher?: Fetch) {
  try {
    const t = await load(db, tenantId);
    if (!t?.s.alerts || !t.s.alertTemplate || !t.s.numbers.length) return;
    const from = await whatsAppNumber(db, vault, tenantId);
    if (!from) return;
    await Promise.allSettled(t.s.numbers.map((n) => sendTemplate(from, n, t.s.alertTemplate, t.s.lang, [what, who], fetcher)));
  } catch { /* the payment is saved and the app and email alerts already went */ }
}

/** The automatic message to a new website enquiry's phone. Once a day per number, so a form can't be used to flood someone. */
export async function whatsAppNewLead(db: PrismaClient, vault: Vault, tenantId: string | null | undefined, phone: string | null | undefined, name: string, fetcher?: Fetch) {
  try {
    if (!tenantId || !phone || waNumber(phone).length < 10) return;
    const t = await load(db, tenantId);
    if (!t?.s.autoLead || !t.s.leadTemplate) return;
    if ((await db.lead.count({ where: { tenantId, phone, createdAt: { gt: new Date(Date.now() - 864e5) } } })) > 1) return;
    const from = await whatsAppNumber(db, vault, tenantId);
    if (from) await sendTemplate(from, phone, t.s.leadTemplate, t.s.lang, [name, t.name], fetcher);
  } catch { /* the enquiry is saved either way */ }
}
