// Housekeeping (Hotel app): the log of every room state change, and the people a room can be given to.
// Where it fits: HotelService writes a log line whenever a room's state or cleaner changes (the housekeeping board, check-in and check-out), and serves the board and the log.
// How it works: a room's state is its `status`: vacant (clean and ready), cleaning (in progress), dirty, blocked (out of order) or occupied (a guest is in; set by check-in and
// check-out, never by hand). Each change adds a HousekeepingLog row (from, to, cleaner, note, who, when); rows are never changed or deleted.
// Rules: queries carry this business; a log line is written in the same transaction as the change it describes.

import { actorIdOf, type BusinessContext } from "@sheetal/platform/core/context";
import { db } from "./repositories.js";

export const HK_STATES = ["vacant", "cleaning", "dirty", "blocked"] as const;
/** What each state is called on the board and in the log. */
export const HK_WORD: Record<string, string> = { vacant: "Clean", cleaning: "In progress", dirty: "Dirty", blocked: "Out of order", occupied: "Guest in room" };

export class HousekeepingRepository {
  add(ctx: BusinessContext, e: { roomId: string; from: string | null; to: string; assigneeId: string | null; note?: string | null }) {
    return db(ctx).housekeepingLog.create({ data: { tenantId: ctx.business.id, roomId: e.roomId, fromStatus: e.from, toStatus: e.to, assigneeId: e.assigneeId, note: e.note || null, byUserId: actorIdOf(ctx) } });
  }
  list(ctx: BusinessContext, o: { roomId?: string; take: number }) {
    return db(ctx).housekeepingLog.findMany({ where: { tenantId: ctx.business.id, ...(o.roomId ? { roomId: o.roomId } : {}) }, orderBy: { createdAt: "desc" }, take: o.take });
  }
  /** The newest log line of each of these rooms. */
  async lastOf(ctx: BusinessContext, roomIds: string[]) {
    if (!roomIds.length) return new Map<string, { createdAt: Date; note: string | null; byUserId: string | null; toStatus: string }>();
    const rows = await db(ctx).housekeepingLog.findMany({ where: { tenantId: ctx.business.id, roomId: { in: roomIds } }, orderBy: { createdAt: "desc" }, distinct: ["roomId"] });
    return new Map(rows.map((r) => [r.roomId, r]));
  }
  /** Active people of the business with their names and role: who a room can be given to. */
  async people(ctx: BusinessContext) {
    const ms = await db(ctx).membership.findMany({ where: { tenantId: ctx.business.id, status: "active" }, include: { user: { select: { id: true, userName: true, firstName: true, lastName: true } }, role: { select: { key: true } } } });
    return ms.map((m) => ({ id: m.userId, name: [m.user.firstName, m.user.lastName].filter(Boolean).join(" ") || m.user.userName, role: m.role.key }));
  }
}
