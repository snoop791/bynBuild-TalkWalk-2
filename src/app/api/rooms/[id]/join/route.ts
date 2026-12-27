import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { members } from "@/db/schema";
import { clientKey, rateLimited, verifySecret } from "@/lib/server/auth";
import { buildIceServers } from "@/lib/server/ice";
import { fail, ok, readJson, roomIdOf, withAuth, type RoomCtx } from "@/lib/server/http";
import { getRoom, latestSignalId, listMembers, pruneOldSignals, purgeStale } from "@/lib/server/rooms";

export const dynamic = "force-dynamic";

const MAX_PARTICIPANTS = 8; // full-mesh WebRTC: keep rooms small

export const POST = withAuth<RoomCtx>(async (req, ctx, user) => {
  const roomId = await roomIdOf(ctx);
  if (!roomId) return fail(400, "invalid_room");
  const room = await getRoom(roomId);
  if (!room) return fail(404, "not_found", "Room does not exist");

  if (room.isPrivate && room.ownerId !== user.id) {
    if (rateLimited(clientKey(req, `join:${roomId}:${user.id}`), 10)) {
      return fail(429, "rate_limited", "Too many attempts");
    }
    const body = await readJson(req);
    const passcode = typeof body?.passcode === "string" ? body.passcode : "";
    if (!room.passcodeHash || !(await verifySecret(passcode, room.passcodeHash))) {
      return fail(403, "wrong_passcode", "Wrong passcode");
    }
  }

  await purgeStale(roomId);
  const current = await listMembers(roomId, room.ownerId);
  const already = current.some((m) => m.userId === user.id);
  if (!already && current.length >= MAX_PARTICIPANTS) return fail(409, "room_full", "Room is full");

  const now = new Date();
  if (already) {
    await db
      .update(members)
      .set({ joinedAt: now, lastSeen: now })
      .where(and(eq(members.roomId, roomId), eq(members.userId, user.id)));
  } else {
    await db.insert(members).values({ roomId, userId: user.id, joinedAt: now, lastSeen: now });
  }
  if (Math.random() < 0.1) await pruneOldSignals();

  return ok({
    room: { id: room.id, name: room.name, isPrivate: room.isPrivate, ownerId: room.ownerId },
    me: { userId: user.id, username: user.username },
    members: await listMembers(roomId, room.ownerId),
    since: await latestSignalId(roomId),
    iceServers: buildIceServers(user.id),
  });
});
