import { NextResponse, type NextRequest } from "next/server";

/**
 * CORS for the API. The Android app loads its UI from https://appassets.androidplatform.net and
 * calls this backend cross-origin. Authentication uses bearer tokens (no cookies), so only an
 * explicit allow-list of origins is needed. Configure extra origins via CORS_ORIGINS (comma separated).
 */
const allowed = (process.env.CORS_ORIGINS ?? "https://appassets.androidplatform.net")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function proxy(req: NextRequest) {
  const origin = req.headers.get("origin");
  const permitted = origin !== null && allowed.includes(origin);
  const headers: Record<string, string> = permitted
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      }
    : {};
  if (req.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });
  const res = NextResponse.next();
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: "/api/:path*" };
