// Paid WhatsApp template messages from a business's own number: alerts to the team's numbers, a visit confirmation and a message to a lead.
// Where it fits: the website's enquiry and payment routes, the chat webhook, bookings in the Inbox and Business -> Channels (settings).
// How it works: the business writes the template in its own Meta account, waits for approval, and enters its name here. Sheetal
// sends it through the business's connected number with two words filled in; Meta bills the business, not Sheetal.
// Templates: team alert "... {{1}} ... {{2}} ..." = what happened, who. Visit = person's name, day and time, business name. Lead message =
// person's name, business name.
// Rules: off until the business turns it on; each number gets only the events chosen for it; a failed message never fails the booking,
// the payment or the enquiry.

import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import type { Fetch } from "../lib/payments.js";

const GRAPH = "https://graph.facebook.com/v21.0";
const Name = z.string().trim().regex(/^[a-z0-9_]*$/, "Use the template's name exactly as in Meta: small letters, numbers and _.").max(120);
const Lang = z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "Language code like en or en_US.");

export const ALERT_EVENTS = ["enquiry", "visit", "requirement", "payment", "chat"] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

const AlertNumber = z.object({
  name: z.string().trim().max(60).default(""),
  phone: z.string().trim().regex(/^\+?[\d -]{7,20}$/, "Write each number with digits only."),
  events: z.array(z.enum(ALERT_EVENTS)).default([...ALERT_EVENTS]),
});

export const WhatsAppMessages = z.object({
  alerts: z.boolean().default(false),
  // A number saved before there were choices was for payment alerts only.
  numbers: z.array(z.preprocess((v) => (typeof v === "string" ? { phone: v, events: ["payment"] } : v), AlertNumber)).max(200, "Up to 200 numbers.").default([]),
  visitTemplate: Name.default(""),
  autoVisit: z.boolean().default(false),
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
    method: "POST", signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${from.token}`, "Content-Type": "application/json" },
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

/** The numbers that asked for any of these events, each once. */
export function numbersFor(s: WhatsAppMessages, events: AlertEvent[]): string[] {
  return [...new Map(s.numbers.filter((n) => n.events.some((e) => events.includes(e))).map((n) => [waNumber(n.phone), n.phone])).values()];
}

/** Tells the team's numbers that asked for this about it. */
export async function whatsAppAlert(db: PrismaClient, vault: Vault, tenantId: string | null | undefined, events: AlertEvent[], what: string, who: string, fetcher?: Fetch) {
  try {
    if (!tenantId) return;
    const t = await load(db, tenantId);
    if (!t?.s.alerts || !t.s.alertTemplate) return;
    const numbers = numbersFor(t.s, events);
    if (!numbers.length) return;
    const from = await whatsAppNumber(db, vault, tenantId);
    if (!from) return;
    await Promise.allSettled(numbers.map((n) => sendTemplate(from, n, t.s.alertTemplate, t.s.lang, [what, who], fetcher)));
  } catch { /* what happened is saved, and the app and email alerts already went */ }
}

/** "6 Dec 2026, 2:30 PM" (Nepal time), from "2026-12-06" and "14:30". */
export function visitWhen(date: string, time?: string | null) {
  const day = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  if (!time) return day;
  const [h = 0, m = 0] = time.split(":").map(Number);
  return `${day}, ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Tells the customer their visit is booked. null = switched off; otherwise whether WhatsApp took it. */
export async function whatsAppVisit(db: PrismaClient, vault: Vault, tenantId: string, phone: string | null | undefined, name: string, when: string, fetcher?: Fetch): Promise<{ error?: string } | null> {
  try {
    const t = await load(db, tenantId);
    if (!t?.s.autoVisit || !t.s.visitTemplate || !phone) return null;
    const from = await whatsAppNumber(db, vault, tenantId);
    if (!from) return { error: "connect your WhatsApp number under Channels." };
    await sendTemplate(from, phone, t.s.visitTemplate, t.s.lang, [name, when, t.name], fetcher);
    return {};
  } catch (e) { return { error: e instanceof Error ? e.message : "it failed." }; }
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
