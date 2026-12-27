import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { members } from "@/db/schema";
import { fail, ok, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const POST = withAuth<RoomCtx>(async (_req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  await db.delete(members).where(and(eq(members.roomId, roomId), eq(members.userId, user.id)));
  return ok();
});
