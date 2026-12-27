import { bearerToken, destroySession } from "@/lib/server/auth";
import { ok, safe } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const POST = safe(async (req: Request) => {
  const token = bearerToken(req);
  if (token) await destroySession(token);
  return ok();
});
