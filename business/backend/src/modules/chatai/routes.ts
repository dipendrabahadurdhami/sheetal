// Business -> Channels -> AI replies: connect a free AI key, choose what the AI may know, test it as a customer, then publish.
// Where it fits: ChatAiPanel.jsx; the answering itself is backend-core/src/domain/chatAi.ts.
// Rules: only people who manage settings; the key is write-only (the screen only ever sees its last 4); saving and publishing are
// audited (never the key). Suggestions from past chats have names, phones and emails blanked and are only added when the person picks them.

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Vault } from "@sheetal/platform/auth/vault";
import { dbOf } from "@sheetal/platform/db/client";
import { badRequest, forbidden } from "@sheetal/platform/core/errors";
import { ChatAiForm, PROVIDERS, askChatAi, chatAiKey, chatAiOf, knowledgeFor, listModels, scrub, type ChatAi, type Provider } from "@sheetal/backend-core/domain/chatAi";
import { SETTINGS_PERM } from "../../../../../apps/workspace/backend/workspace.service.js";
import { workspaceOf, type Workspace } from "../access.js";

export async function chatAiRoutes(app: FastifyInstance, opts: { fetch?: typeof fetch } = {}) {
  const vault = new Vault(app.config.SECRETS_KEY, app.config.NODE_ENV === "production");
  const db = () => dbOf(app);
  const workspace = (request: Parameters<typeof workspaceOf>[0]) => {
    const ws = workspaceOf(request);
    if (!ws.can(SETTINGS_PERM)) throw forbidden("Only the owner or a manager can do this.");
    return ws;
  };
  const save = (tenantId: string, v: ChatAi) => db().appSetting.upsert({ where: { key: chatAiKey(tenantId) }, create: { key: chatAiKey(tenantId), value: v as object }, update: { value: v as object } });
  const audit = (ws: Workspace, ip: string, action: string, target: string) => db().auditLog.create({ data: { actorId: ws.user.id, tenantId: ws.tenantId, action, target, ip } });
  const keyOf = (s: ChatAi) => {
    try { return s.key && s.provider ? { key: vault.open(s.key), provider: s.provider } : null; } catch { return null; }
  };
  const view = (s: ChatAi) => {
    const { key, ...rest } = s;
    return { ...rest, provider: s.provider ?? null, hasKey: !!key, last4: s.last4 ?? null };
  };
  const providers = Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, keyUrl: p.keyUrl }));

  app.get("/chat-ai", async (request) => {
    const ws = workspace(request);
    const [s, listings, chats] = await Promise.all([
      chatAiOf(db(), ws.tenantId),
      db().listing.count({ where: { tenantId: ws.tenantId, status: "published", reviewHold: false, deletedAt: null } }),
      db().channelAccount.count({ where: { tenantId: ws.tenantId, active: true } }),
    ]);
    return { data: view(s), meta: { providers, listings, chats } };
  });

  // Connect: the key is tried against the service first; a key it refuses is not kept.
  app.put("/chat-ai/key", { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (request) => {
    const ws = workspace(request);
    const b = z.object({ provider: z.enum(Object.keys(PROVIDERS) as [Provider, ...Provider[]]), key: z.string().trim().regex(/^[A-Za-z0-9_.-]{20,300}$/, "Copy the whole key, with no spaces.") }).parse(request.body);
    let models: string[];
    try { models = await listModels(b.provider, b.key, opts.fetch); }
    catch (e) { throw badRequest(e instanceof Error ? e.message : "The AI service didn't answer."); }
    if (!models.length) throw badRequest("This key has no chat model.");
    const s = await chatAiOf(db(), ws.tenantId);
    await save(ws.tenantId, { ...s, provider: b.provider, key: vault.seal(b.key), last4: b.key.slice(-4), model: models[0]! });
    await audit(ws, request.ip, "chatai.key_saved", b.provider);
    return { message: "Connected. Now test it.", data: { models } };
  });

  app.get("/chat-ai/models", async (request) => {
    const k = keyOf(await chatAiOf(db(), workspace(request).tenantId));
    if (!k) return { data: [] };
    return { data: await listModels(k.provider, k.key, opts.fetch).catch(() => []) };
  });

  app.delete("/chat-ai/key", async (request) => {
    const ws = workspace(request);
    const s = await chatAiOf(db(), ws.tenantId);
    await save(ws.tenantId, { ...s, provider: undefined, key: undefined, last4: undefined, model: "", published: false });
    await audit(ws, request.ip, "chatai.key_removed", "ai");
    return { message: "Removed. The AI no longer replies." };
  });

  app.put("/chat-ai", async (request) => {
    const ws = workspace(request);
    const b = ChatAiForm.parse(request.body);
    const s = await chatAiOf(db(), ws.tenantId);
    if (b.published && !s.key) throw badRequest("Connect your AI key first.");
    await save(ws.tenantId, { ...s, ...b, model: b.model || s.model });
    if (b.published !== s.published) await audit(ws, request.ip, "chatai.published", b.published ? "on" : "off");
    return { message: b.published ? (s.published ? "Saved." : "Published. The AI now answers your connected chats.") : "Saved. The AI is not replying to customers." };
  });

  // Exactly what the AI is given, so the person can see there is nothing private in it.
  app.post("/chat-ai/knowledge", async (request) => {
    const ws = workspace(request);
    const b = ChatAiForm.parse(request.body);
    return { data: { text: await knowledgeFor(db(), ws.tenantId, b, app.config.SITE_URL) } };
  });

  // "Test as a customer": the unsaved screen settings with the saved key. Nothing is sent to anyone.
  app.post("/chat-ai/test", { config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (request) => {
    const ws = workspace(request);
    const b = z.object({ settings: ChatAiForm, turns: z.array(z.object({ from: z.enum(["customer", "business"]), text: z.string().trim().min(1).max(1500) })).min(1).max(20) }).parse(request.body);
    const s = await chatAiOf(db(), ws.tenantId);
    const k = keyOf(s);
    if (!k) throw badRequest("Connect your AI key first.");
    try { return { data: { reply: await askChatAi(db(), k.key, k.provider, ws.tenantId, { ...b.settings, model: b.settings.model || s.model }, b.turns, app.config.SITE_URL, opts.fetch) } }; }
    catch (e) { throw badRequest(e instanceof Error ? e.message : "The AI didn't answer."); }
  });

  // Questions customers asked in chats that a person answered: ideas for "Questions and answers".
  app.get("/chat-ai/suggestions", async (request) => {
    const ws = workspace(request);
    const leads = await db().lead.findMany({
      where: { tenantId: ws.tenantId, messages: { some: { direction: "out", userId: { not: null } } } },
      orderBy: { lastAt: "desc" }, take: 80, select: { name: true, message: true, messages: { orderBy: { createdAt: "asc" }, take: 40, select: { direction: true, body: true, userId: true } } },
    });
    const found = new Map<string, { q: string; a: string }>();
    for (const l of leads) {
      const names = l.name.split(/\s+/).filter((n) => n.length >= 3).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const clean = (text: string) => scrub(names.length ? text.replace(new RegExp(`(${names.join("|")})`, "gi"), "[name]") : text).replace(/\s+/g, " ").trim();
      let asked = l.message ?? "";
      for (const m of l.messages) {
        if (m.direction === "in") asked = m.body;
        else if (m.userId && asked && !m.body.startsWith("(WhatsApp template")) {
          const q = clean(asked).slice(0, 200), a = clean(m.body).slice(0, 600);
          if (q.length >= 4 && a.length >= 4) found.set(q.toLowerCase(), { q, a });
          asked = "";
        }
      }
      if (found.size >= 30) break;
    }
    return { data: [...found.values()].slice(0, 30) };
  });
}
