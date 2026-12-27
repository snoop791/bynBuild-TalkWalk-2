import { buildIceServers } from "@/lib/server/ice";
import { ok, withAuth } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export const GET = withAuth(async (_req: Request, _ctx: unknown, user) => ok({ iceServers: buildIceServers(user.id) }));
