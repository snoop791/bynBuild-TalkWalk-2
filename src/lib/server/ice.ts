import { createHmac } from "node:crypto";

export type IceServer = { urls: string[]; username?: string; credential?: string };

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function stunUrls(): string[] {
  const configured = list(process.env.STUN_URLS);
  return configured.length > 0 ? configured : ["stun:stun.l.google.com:19302"];
}

export function turnConfigured(): boolean {
  return list(process.env.TURN_URLS).length > 0;
}

/**
 * ICE server list for WebRTC clients.
 * - STUN_URLS: comma separated (default: a free public STUN server).
 * - TURN_URLS + TURN_SECRET: short-lived credentials (coturn `use-auth-secret` / TURN REST API).
 * - TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL: static credentials.
 * Nothing is hard-coded; without TURN_URLS no TURN server is advertised.
 */
export function buildIceServers(userId: number): IceServer[] {
  const servers: IceServer[] = [{ urls: stunUrls() }];
  const turnUrls = list(process.env.TURN_URLS);
  if (turnUrls.length > 0) {
    const secret = process.env.TURN_SECRET;
    if (secret) {
      const expiry = Math.floor(Date.now() / 1000) + 6 * 3600;
      const username = `${expiry}:${userId}`;
      const credential = createHmac("sha1", secret).update(username).digest("base64");
      servers.push({ urls: turnUrls, username, credential });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      servers.push({
        urls: turnUrls,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      });
    }
  }
  return servers;
}
