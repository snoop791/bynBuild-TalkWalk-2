import { authenticate, type AuthUser } from "./auth";

export function ok(data: Record<string, unknown> = {}, status = 200): Response {
  return Response.json({ ok: true, ...data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, code: string, message?: string): Response {
  return Response.json(
    { ok: false, error: { code, message: message ?? code } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/** Reads a JSON object body (max 32 KB). Returns null for anything else. */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text();
    if (text.length > 32_768) return null;
    const value: unknown = JSON.parse(text || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

type Handler<C> = (req: Request, ctx: C, user: AuthUser) => Promise<Response>;

/** Wraps a route handler: authentication + uniform error handling (no internals leaked). */
export function withAuth<C>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const user = await authenticate(req);
      if (!user) return fail(401, "unauthorized", "Login required");
      return await handler(req, ctx, user);
    } catch (error) {
      console.error("route error", error instanceof Error ? error.message : "unknown");
      return fail(500, "internal_error", "Internal server error");
    }
  };
}

export function safe<C>(handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      return await handler(req, ctx);
    } catch (error) {
      console.error("route error", error instanceof Error ? error.message : "unknown");
      return fail(500, "internal_error", "Internal server error");
    }
  };
}

export type RoomCtx = { params: Promise<{ id: string }> };

export async function roomIdOf(ctx: RoomCtx): Promise<number | null> {
  const { id } = await ctx.params;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}
