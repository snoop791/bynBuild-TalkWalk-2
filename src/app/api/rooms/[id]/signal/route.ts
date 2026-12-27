import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { members, signals } from "@/db/schema";
import { fail, ok, readJson, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";

export const dynamic = "force-dynamic";

const TYPES = new Set(["offer", "answer", "ice", "ptt"]);

/** Relays a signalling message to one participant (or all, for "ptt"). */
export const POST = withAuth<RoomCtx>(async (req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  const body = await readJson(req);
  const type = typeof body?.type === "string" ? body.type : "";
  if (!TYPES.has(type)) return fail(400, "invalid_type");
  const payload = JSON.stringify(body?.payload ?? null);
  if (payload.length > 16_384) return fail(413, "payload_too_large");

  const [me] = await db
    .select({ muted: members.muted })
    .from(members)
    .where(and(eq(members.roomId, roomId), eq(members.userId, user.id)))
    .limit(1);
  if (!me) return fail(403, "not_member", "You are not in this room");

  let to: number | null = null;
  if (type === "ptt") {
    if (me.muted && (body?.payload as { active?: boolean } | undefined)?.active === true) {
      return fail(403, "muted", "You were muted by the room owner");
    }
  } else {
    to = typeof body?.to === "number" ? body.to : NaN;
    if (!Number.isInteger(to) || to === user.id) return fail(400, "invalid_target");
    const [target] = await db
      .select({ userId: members.userId })
      .from(members)
      .where(and(eq(members.roomId, roomId), eq(members.userId, to)))
      .limit(1);
    if (!target) return fail(404, "target_not_in_room");
  }

  await db.insert(signals).values({ roomId, fromUserId: user.id, toUserId: to, type, payload });
  return ok();
});
