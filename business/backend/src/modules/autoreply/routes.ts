// Business -> Channels, "Automatic replies": the welcome, keyword answers and the thank-you email.
// Rules: only people who manage settings see or change them; a business changes only its own.

import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { dbOf } from "@sheetal/platform/db/client";
import { forbidden } from "@sheetal/platform/core/errors";
import { AutoReply, autoReplyIn } from "@sheetal/backend-core/domain/autoReply";
import { SETTINGS_PERM } from "../../../../../apps/workspace/backend/workspace.service.js";
import { workspaceOf } from "../access.js";

export async function autoReplyRoutes(app: FastifyInstance) {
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
}
