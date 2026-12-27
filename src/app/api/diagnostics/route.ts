import { count, gt } from "drizzle-orm";
import { db } from "@/db";
import { members, rooms, users } from "@/db/schema";
import { stunUrls, turnConfigured } from "@/lib/server/ice";
import { ok, safe } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** Public, non-sensitive server diagnostics (no user names, no secrets). */
export const GET = safe(async () => {
  const started = Date.now();
  const [u] = await db.select({ n: count() }).from(users);
  const [r] = await db.select({ n: count() }).from(rooms);
  const [m] = await db
    .select({ n: count() })
    .from(members)
    .where(gt(members.lastSeen, new Date(Date.now() - 30_000)));
  return ok({
    database: { ok: true, latencyMs: Date.now() - started },
    counts: { users: u.n, rooms: r.n, activeParticipants: m.n },
    webrtc: { stunServers: stunUrls().length, turnConfigured: turnConfigured() },
    version: "0.1.0",
    time: new Date().toISOString(),
  });
});
