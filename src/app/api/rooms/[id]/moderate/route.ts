import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { members, signals } from "@/db/schema";
import { fail, ok, readJson, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";
import { getRoom } from "@/lib/server/rooms";

export const dynamic = "force-dynamic";

/** Owner-only moderation: kick, mute, unmute. */
export const POST = withAuth<RoomCtx>(async (req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  const room = await getRoom(roomId);
  if (!room) return fail(404, "not_found");
  if (room.ownerId !== user.id) return fail(403, "forbidden", "Only the room owner can moderate");
  const body = await readJson(req);
  const action = typeof body?.action === "string" ? body.action : "";
  const target = typeof body?.userId === "number" ? body.userId : NaN;
  if (!Number.isInteger(target) || target === user.id) return fail(400, "invalid_target");
  const where = and(eq(members.roomId, roomId), eq(members.userId, target));
  if (action === "kick") {
    await db.delete(members).where(where);
    // Tell the removed user why (delivered even though they are no longer a member).
    await db.insert(signals).values({ roomId, fromUserId: user.id, toUserId: target, type: "kicked", payload: "null" });
  } else if (action === "mute" || action === "unmute") {
    await db.update(members).set({ muted: action === "mute" }).where(where);
  } else {
    return fail(400, "invalid_action");
  }
  return ok();
});
