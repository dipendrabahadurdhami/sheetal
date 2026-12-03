// A business's own "Post a requirement" form: which of the standard questions it asks, its own extra questions, the fee and QR, and
// who is told about payments.
// Where it fits: the website's step-by-step requirement page reads it; Business -> Requirements edits it.
// How it works: kept in the business's settings under "requirementForm". The menu and footer "Post a requirement" links go to one
// business, named by the app setting "requirement_home".
// Rules: off unless the business switches it on; a fee needs a QR to pay to.

import { z } from "zod";
import type { Db } from "@sheetal/platform/db/client";
import { FieldSchema } from "./forms.js";

export const QUESTIONS = ["areas", "budget", "when", "bedrooms", "road", "parking", "facilities", "notes", "email", "contactBy"] as const;
export const EXTRA_TYPES = ["short", "long", "single", "multi", "dropdown", "number", "money", "date"] as const;
export const SHEETAL_QR = "/pay/fonepay-qr.png";
export const HOME_KEY = "requirement_home";

export const RequirementForm = z.object({
  enabled: z.boolean().default(false),
  hidden: z.array(z.enum(QUESTIONS)).max(QUESTIONS.length).default([]),
  extra: z.array(FieldSchema.refine((f) => (EXTRA_TYPES as readonly string[]).includes(f.type), "That kind of question can't be used here.")
    .refine((f) => !!f.label.trim(), "Every question needs a label.")
    .refine((f) => !["single", "multi", "dropdown"].includes(f.type) || (f.opts.length > 0 && f.opts.every(Boolean)), "Fill in the choices.")).max(10, "Up to 10 extra questions.").default([]),
  fee: z.number().int().min(0).max(100_000).default(0),
  qrUrl: z.union([z.literal(""), z.literal(SHEETAL_QR), z.string().max(600_000, "The QR picture can be up to 400 KB.").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG, JPG or WebP picture.")]).default(""),
  note: z.string().trim().max(300).default(""),
  alertUserIds: z.array(z.string().max(40)).max(10, "Up to 10 people.").default([]),
});
export type RequirementFormSettings = z.infer<typeof RequirementForm>;

export const formIn = (settings: unknown): RequirementFormSettings => {
  const r = RequirementForm.safeParse((settings as { requirementForm?: unknown } | null)?.requirementForm ?? {});
  return r.success ? r.data : RequirementForm.parse({});
};

export async function requirementHome(db: Db): Promise<string | null> {
  const v = (await db.appSetting.findUnique({ where: { key: HOME_KEY } }))?.value as { tenantId?: string } | undefined;
  return v?.tenantId ?? null;
}

/** The chosen people who are still active members of the business, with their email. */
export async function alertPeople(db: Db, tenantId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db.membership.findMany({ where: { tenantId, userId: { in: ids }, status: "active" }, select: { user: { select: { id: true, email: true } } } });
  return rows.map((m) => m.user);
}
