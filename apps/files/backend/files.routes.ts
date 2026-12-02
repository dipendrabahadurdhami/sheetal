// Files addresses. Registered with the request's own context (files are business-wide; who sees what is decided in files.service.ts).
//   GET  /files/list?folderId=            the folders and files this person may see at the top or in a folder, with the path
//   GET  /files/usage                     used storage against the limit (edition, pack, extra storage)
//   GET  /files/folders                   every folder this person may add to, with its path ("Move to")
//   GET  /files/people                    the people a file can be shared with
//   POST /files/folders { name, parentId? }      PATCH /files/folders/:id { name?, parentId? }      DELETE /files/folders/:id
//   POST /files { name, folderId?, data }        upload (data = the file in base64, up to 20 MB)
//   PATCH /files/:id { name?, folderId? }        DELETE /files/:id
//   GET  /files/:id/file?download=1       the file itself (shown in the browser for PDF and photos, else a download)
//   GET  /files/share?targetType&targetId        who it is shared with          PUT /files/share { targetType, targetId, everyone, userIds }
// Rules: every check is in files.service.ts.

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { FileService } from "./files.service.js";

export interface FileRoutesOptions { contextOf: (req: FastifyRequest) => Promise<BusinessContext> }

export async function fileRoutes(app: FastifyInstance, opts: FileRoutesOptions) {
  const s = new FileService({ mediaDir: () => (app as unknown as { config?: { MEDIA_DIR?: string } }).config?.MEDIA_DIR, log: app.log });
  const ctx = opts.contextOf;
  type P = { Params: { id: string } };
  app.get<{ Querystring: { folderId?: string } }>("/files/list", async (req) => ({ data: await s.list(await ctx(req), req.query.folderId || null) }));
  app.get("/files/usage", async (req) => ({ data: await s.usage(await ctx(req)) }));
  app.get("/files/folders", async (req) => ({ data: await s.folderList(await ctx(req)) }));
  app.get("/files/people", async (req) => ({ data: await s.people(await ctx(req)) }));
  app.post("/files/folders", async (req) => s.makeFolder(await ctx(req), req.body));
  app.patch<P>("/files/folders/:id", async (req) => s.changeFolder(await ctx(req), req.params.id, req.body));
  app.delete<P>("/files/folders/:id", async (req) => s.removeFolder(await ctx(req), req.params.id));
  app.post("/files", { bodyLimit: 32 * 1024 * 1024, config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => s.upload(await ctx(req), req.body));
  app.get<{ Querystring: { targetType?: string; targetId?: string } }>("/files/share", async (req) => ({ data: await s.shares(await ctx(req), req.query.targetType ?? "", req.query.targetId ?? "") }));
  app.put("/files/share", async (req) => s.share(await ctx(req), req.body));
  app.patch<P>("/files/:id", async (req) => s.changeFile(await ctx(req), req.params.id, req.body));
  app.delete<P>("/files/:id", async (req) => s.removeFile(await ctx(req), req.params.id));
  app.get<P & { Querystring: { download?: string } }>("/files/:id/file", async (req, reply) => {
    const f = await s.open(await ctx(req), req.params.id, req.query.download === "1");
    const safe = f.name.replace(/[^\w.() -]+/g, "_");
    return reply.header("content-type", f.type).header("content-disposition", `${f.inline ? "inline" : "attachment"}; filename="${safe}"`)
      .header("cache-control", "private, no-store").header("x-content-type-options", "nosniff").header("content-security-policy", "sandbox").send(f.data);
  });
}
