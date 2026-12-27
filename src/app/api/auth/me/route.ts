import { ok, withAuth } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (_req: Request, _ctx: unknown, user) => ok({ user }));
