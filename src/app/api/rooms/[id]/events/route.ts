import { and, asc, eq, gt, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { members, signals } from "@/db/schema";
import { fail, ok, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";
import { getRoom, isMember, listMembers, purgeStale } from "@/lib/server/rooms";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Long-poll endpoint. Returns as soon as there are new signals for the caller or the
 * participant list changed (compared with the client's `mv` version), otherwise after ~20 s.
 * Every call doubles as a presence heartbeat; silent clients are purged after 30 s.
 */
export const GET = withAuth<RoomCtx>(async (req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  const url = new URL(req.url);
  const after = Math.max(0, Number(url.searchParams.get("after")) || 0);
  const clientVersion = url.searchParams.get("mv") ?? "";
  const room = await getRoom(roomId);
  if (!room) return fail(404, "not_found", "Room no longer exists");

  const deadline = Date.now() + 20_000;
  let lastBeat = 0;
  for (;;) {
    if (!(await isMember(roomId, user.id))) {
      const [kicked] = await db
        .select({ id: signals.id })
        .from(signals)
        .where(and(eq(signals.roomId, roomId), eq(signals.toUserId, user.id), eq(signals.type, "kicked"), gt(signals.id, after)))
        .limit(1);
      return kicked ? fail(403, "kicked", "You were removed from the room") : fail(403, "not_member", "You are not in this room");
    }
    if (Date.now() - lastBeat > 8_000) {
      await db
        .update(members)
        .set({ lastSeen: new Date() })
        .where(and(eq(members.roomId, roomId), eq(members.userId, user.id)));
      await purgeStale(roomId);
      lastBeat = Date.now();
    }
    const list = await listMembers(roomId, room.ownerId);
    const version = list.map((m) => `${m.userId}:${m.joinedAt}:${m.muted ? 1 : 0}`).join(",");
    const events = await db
      .select()
      .from(signals)
      .where(
        and(
          eq(signals.roomId, roomId),
          gt(signals.id, after),
          or(isNull(signals.toUserId), eq(signals.toUserId, user.id)),
          ne(signals.fromUserId, user.id),
        ),
      )
      .orderBy(asc(signals.id))
      .limit(100);
    if (events.length > 0 || version !== clientVersion || Date.now() >= deadline || req.signal.aborted) {
      const last = events.length > 0 ? events[events.length - 1].id : after;
      return ok({
        last,
        version,
        members: list,
        events: events.map((e) => ({
          id: e.id,
          from: e.fromUserId,
          type: e.type,
          payload: e.payload,
        })),
      });
    }
    await sleep(400);
  }
});
