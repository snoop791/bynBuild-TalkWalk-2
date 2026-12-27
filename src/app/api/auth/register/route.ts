import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, hashSecret, clientKey, rateLimited } from "@/lib/server/auth";
import { fail, ok, readJson, safe } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const POST = safe(async (req: Request) => {
  const body = await readJson(req);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (rateLimited(clientKey(req, "register"), 10)) return fail(429, "rate_limited", "Too many attempts");
  if (!/^[A-Za-z0-9_.-]{3,24}$/.test(username)) return fail(400, "invalid_username", "3-24 letters, digits, . _ -");
  if (password.length < 8 || password.length > 128) return fail(400, "invalid_password", "8-128 characters");
  const passwordHash = await hashSecret(password);
  try {
    const [row] = await db.insert(users).values({ username, passwordHash }).returning({ id: users.id });
    const token = await createSession(row.id);
    return ok({ token, user: { id: row.id, username } }, 201);
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (code === "23505") return fail(409, "username_taken", "Username already taken");
    throw error;
  }
});
