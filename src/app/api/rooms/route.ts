import { count, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { members, rooms, users } from "@/db/schema";
import { hashSecret } from "@/lib/server/auth";
import { fail, ok, readJson, withAuth } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** Lists public rooms plus private rooms owned by the caller. */
export const GET = withAuth(async (req: Request, _ctx: unknown, user) => {
  // Lookup by exact name (used to join private rooms): returns only id/name/privacy flag.
  const lookup = new URL(req.url).searchParams.get("name");
  if (lookup !== null) {
    const [found] = await db
      .select({ id: rooms.id, name: rooms.name, isPrivate: rooms.isPrivate })
      .from(rooms)
      .where(eq(rooms.name, lookup.trim()))
      .limit(1);
    return ok({ rooms: found ? [found] : [] });
  }
  const rows = await db
    .select({
      id: rooms.id,
      name: rooms.name,
      isPrivate: rooms.isPrivate,
      ownerId: rooms.ownerId,
      ownerName: users.username,
      participants: sql<number>`(select count(*) from ${members} where ${members.roomId} = ${rooms.id} and ${members.lastSeen} > now() - interval '30 seconds')`,
    })
    .from(rooms)
    .innerJoin(users, eq(users.id, rooms.ownerId))
    .where(or(eq(rooms.isPrivate, false), eq(rooms.ownerId, user.id)))
    .orderBy(rooms.name);
  return ok({
    rooms: rows.map((r) => ({
      id: r.id,
      name: r.name,
      isPrivate: r.isPrivate,
      ownerName: r.ownerName,
      isOwner: r.ownerId === user.id,
      participants: Number(r.participants),
    })),
  });
});

export const POST = withAuth(async (req: Request, _ctx: unknown, user) => {
  const body = await readJson(req);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const isPrivate = body?.isPrivate === true;
  const passcode = typeof body?.passcode === "string" ? body.passcode : "";
  if (!/^[\p{L}\p{N} _.-]{3,32}$/u.test(name)) return fail(400, "invalid_name", "3-32 characters");
  if (isPrivate && (passcode.length < 4 || passcode.length > 64)) {
    return fail(400, "invalid_passcode", "Private rooms need a passcode (4-64 characters)");
  }
  const [owned] = await db.select({ n: count() }).from(rooms).where(eq(rooms.ownerId, user.id));
  if (owned.n >= 10) return fail(429, "room_limit", "Room limit reached");
  const passcodeHash = isPrivate ? await hashSecret(passcode) : null;
  try {
    const [room] = await db
      .insert(rooms)
      .values({ name, isPrivate, passcodeHash, ownerId: user.id })
      .returning({ id: rooms.id });
    return ok({ room: { id: room.id, name, isPrivate } }, 201);
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") return fail(409, "name_taken", "Room name already exists");
    throw error;
  }
});
