import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { clientKey, createSession, rateLimited, verifySecret } from "@/lib/server/auth";
import { fail, ok, readJson, safe } from "@/lib/server/http";

export const dynamic = "force-dynamic";

// Pre-computed hash so unknown users cost the same time as known ones.
const DUMMY = "s1$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==";

export const POST = safe(async (req: Request) => {
  const body = await readJson(req);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!username || !password || username.length > 24 || password.length > 128) {
    return fail(400, "invalid_credentials", "Invalid credentials");
  }
  if (rateLimited(clientKey(req, `login:${username.toLowerCase()}`), 8)) {
    return fail(429, "rate_limited", "Too many attempts, try again later");
  }
  const [user] = await db.select().from(users).where(eq(users.username, username)).limit(1);
  const valid = await verifySecret(password, user?.passwordHash ?? DUMMY);
  if (!user || !valid) return fail(401, "invalid_credentials", "Wrong username or password");
  const token = await createSession(user.id);
  return ok({ token, user: { id: user.id, username: user.username } });
});
