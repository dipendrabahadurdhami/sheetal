// A business's automatic replies: a welcome and keyword answers on WhatsApp, Messenger and Instagram, and a thank-you email to a new enquiry.
// Where it fits: the Meta webhook (CRM finder service), the website's enquiry routes and Business -> Channels (settings).
// How it works: settings live in the business's settings under "autoReply". A keyword rule wins; else the welcome goes to a new contact.
// Rules: off until the business switches it on; replies only answer a message that just arrived (inside Meta's 24-hour window).

import { z } from "zod";
import type { PrismaClient } from "@prisma/client";

export const AutoReply = z.object({
  enabled: z.boolean().default(false),
  welcome: z.string().trim().max(900).default(""),
  rules: z.array(z.object({ words: z.string().trim().min(2, "Write the words to look for.").max(200), reply: z.string().trim().min(2, "Write the answer.").max(900) })).max(10).default([]),
  thankYou: z.boolean().default(false),
  thankYouText: z.string().trim().max(1500).default(""),
});
export type AutoReply = z.infer<typeof AutoReply>;

export const autoReplyIn = (settings: unknown): AutoReply => {
  const r = AutoReply.safeParse((settings as { autoReply?: unknown } | null)?.autoReply ?? {});
  return r.success ? r.data : AutoReply.parse({});
};

/** The text to send back, or null. Words are comma separated and matched anywhere in the message, ignoring case. */
export function pickReply(s: AutoReply, text: string, firstMessage: boolean): string | null {
  if (!s.enabled) return null;
  const said = text.toLowerCase();
  const rule = s.rules.find((r) => r.words.split(",").map((w) => w.trim().toLowerCase()).some((w) => w && said.includes(w)));
  return rule?.reply ?? (firstMessage && s.welcome ? s.welcome : null);
}

type Mailer = { send(m: { to: string; subject: string; text: string }): Promise<unknown> };
/** Emails the thank-you to someone who just sent an enquiry. A failed email never fails the enquiry. */
export async function thankLead(db: PrismaClient, mailer: Mailer, tenantId: string | null | undefined, to: string | null | undefined, name: string) {
  if (!tenantId || !to) return;
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { name: true, phone: true, settings: true } });
  const s = autoReplyIn(t?.settings);
  if (!t || !s.thankYou) return;
  const text = s.thankYouText || "Thank you for your enquiry. We have received it and will contact you soon.";
  await mailer.send({ to, subject: `Thank you from ${t.name}`, text: `Namaste ${name},\n\n${text}\n\n${t.name}${t.phone ? ` · ${t.phone}` : ""}` }).catch(() => undefined);
}
