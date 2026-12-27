import { and, asc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { members, rooms, signals, users } from "@/db/schema";

export const STALE_SECONDS = 30;

export type MemberView = {
  userId: number;
  username: string;
  joinedAt: number;
  muted: boolean;
  isOwner: boolean;
};

export async function purgeStale(roomId: number): Promise<void> {
  await db
    .delete(members)
    .where(and(eq(members.roomId, roomId), lt(members.lastSeen, new Date(Date.now() - STALE_SECONDS * 1000))));
}

export async function listMembers(roomId: number, ownerId: number): Promise<MemberView[]> {
  const rows = await db
    .select({
      userId: members.userId,
      username: users.username,
      joinedAt: members.joinedAt,
      muted: members.muted,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.roomId, roomId))
    .orderBy(asc(members.joinedAt), asc(members.userId));
  return rows.map((r) => ({
    userId: r.userId,
    username: r.username,
    joinedAt: r.joinedAt.getTime(),
    muted: r.muted,
    isOwner: r.userId === ownerId,
  }));
}

export async function latestSignalId(roomId: number): Promise<number> {
  const [row] = await db
    .select({ max: sql<number>`coalesce(max(${signals.id}), 0)` })
    .from(signals)
    .where(eq(signals.roomId, roomId));
  return Number(row?.max ?? 0);
}

export async function getRoom(roomId: number) {
  const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId)).limit(1);
  return room ?? null;
}

export async function isMember(roomId: number, userId: number): Promise<boolean> {
  const [row] = await db
    .select({ userId: members.userId })
    .from(members)
    .where(and(eq(members.roomId, roomId), eq(members.userId, userId)))
    .limit(1);
  return Boolean(row);
}

export async function pruneOldSignals(): Promise<void> {
  await db.delete(signals).where(lt(signals.createdAt, new Date(Date.now() - 10 * 60_000)));
}
