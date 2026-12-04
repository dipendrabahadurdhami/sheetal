// Business -> Channels: "Automatic replies" (welcome, keyword answers, thank-you email) and "Paid WhatsApp messages" (templates).
// Rules: only people who manage settings see or change them; a business changes only its own.

import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { Vault } from "@sheetal/platform/auth/vault";
import { WhatsAppMessages, sendTemplate, whatsAppIn, whatsAppNumber } from "@sheetal/backend-core/domain/whatsappTemplates";
import { dbOf } from "@sheetal/platform/db/client";
import { badRequest, forbidden } from "@sheetal/platform/core/errors";
import { AutoReply, autoReplyIn } from "@sheetal/backend-core/domain/autoReply";
import { SETTINGS_PERM } from "../../../../../apps/workspace/backend/workspace.service.js";
import { workspaceOf } from "../access.js";

export async function autoReplyRoutes(app: FastifyInstance, opts: { fetch?: typeof fetch } = {}) {
  const vault = new Vault(app.config.SECRETS_KEY, app.config.NODE_ENV === "production");
  const db = () => dbOf(app);
  const workspace = (request: Parameters<typeof workspaceOf>[0]) => {
    const ws = workspaceOf(request);
    if (!ws.can(SETTINGS_PERM)) throw forbidden("Only the owner or a manager can do this.");
    return ws;
  };
  const settings = async (tenantId: string) => (await db().tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { settings: true } })).settings;

  app.get("/auto-reply", async (request) => ({ data: autoReplyIn(await settings(workspace(request).tenantId)) }));

  app.put("/auto-reply", async (request) => {
    const ws = workspace(request);
    const b = AutoReply.parse(request.body);
    await db().tenant.update({ where: { id: ws.tenantId }, data: { settings: { ...(await settings(ws.tenantId) as object), autoReply: b } as Prisma.InputJsonValue } });
    await db().auditLog.create({ data: { actorId: ws.user.id, tenantId: ws.tenantId, action: "autoreply.saved", target: `${b.enabled ? "chat on" : "chat off"}, ${b.thankYou ? "thank-you on" : "thank-you off"}`, ip: request.ip } });
    return { message: "Saved." };
  });

  app.get("/whatsapp-messages", async (request) => {
    const ws = workspace(request);
    return { data: whatsAppIn(await settings(ws.tenantId)), meta: { connected: !!(await db().channelAccount.findFirst({ where: { tenantId: ws.tenantId, kind: "whatsapp", active: true } })) } };
  });

  app.put("/whatsapp-messages", async (request) => {
    const ws = workspace(request);
    const b = WhatsAppMessages.parse(request.body);
    if (b.alerts && (!b.alertTemplate || !b.numbers.length)) throw badRequest("For team alerts, enter the template name and at least one number.");
    if (b.autoVisit && !b.visitTemplate) throw badRequest("Enter the visit message template name.");
    if (b.autoLead && !b.leadTemplate) throw badRequest("Enter the lead message template name.");
    await db().tenant.update({ where: { id: ws.tenantId }, data: { settings: { ...(await settings(ws.tenantId) as object), whatsappMessages: b } as Prisma.InputJsonValue } });
    await db().auditLog.create({ data: { actorId: ws.user.id, tenantId: ws.tenantId, action: "whatsapp.messages_saved", target: `alerts ${b.alerts ? `on (${b.numbers.length})` : "off"}, visits ${b.autoVisit ? "on" : "off"}, new leads ${b.autoLead ? "on" : "off"}`, ip: request.ip } });
    return { message: "Saved." };
  });

  // Sends the saved team alert, with test words, to one saved number or to all of them, and says what Meta answered.
  app.post("/whatsapp-messages/test", { config: { rateLimit: { max: 3, timeWindow: "10 minutes" } } }, async (request) => {
    const ws = workspace(request);
    const s = whatsAppIn(await settings(ws.tenantId));
    const { phone } = z.object({ phone: z.string().max(30).optional() }).parse(request.body ?? {});
    const numbers = s.numbers.map((n) => n.phone).filter((n) => !phone || n === phone);
    if (!s.alertTemplate || !numbers.length) throw badRequest("Save the alert template name and numbers first.");
    const from = await whatsAppNumber(db(), vault, ws.tenantId);
    if (!from) throw badRequest("Connect your WhatsApp Business number first.");
    const results = await Promise.allSettled(numbers.map((n) => sendTemplate(from, n, s.alertTemplate, s.lang, ["Test alert", "Sheetal"], opts.fetch)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    const ok = results.filter((r) => r.status === "fulfilled").length;
    if (failed) throw badRequest(`Sent ${ok} of ${numbers.length}. WhatsApp said: ${failed.reason instanceof Error ? failed.reason.message : "failed"}`);
    return { message: `Test sent to ${ok} number${ok === 1 ? "" : "s"}.` };
  });
}
