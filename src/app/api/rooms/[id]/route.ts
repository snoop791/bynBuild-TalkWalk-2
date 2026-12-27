import { eq } from "drizzle-orm";
import { db } from "@/db";
import { rooms } from "@/db/schema";
import { fail, ok, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";
import { getRoom } from "@/lib/server/rooms";

export const dynamic = "force-dynamic";

/** Deletes a room (owner only). Members and signals are removed by cascade. */
export const DELETE = withAuth<RoomCtx>(async (_req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  const room = await getRoom(roomId);
  if (!room) return fail(404, "not_found");
  if (room.ownerId !== user.id) return fail(403, "forbidden", "Only the owner can delete the room");
  await db.delete(rooms).where(eq(rooms.id, roomId));
  return ok();
});
