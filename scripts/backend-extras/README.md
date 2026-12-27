# TalkiWalki Backend

Eigenständige Backend-Komponente (Next.js 16 Route Handlers + PostgreSQL via Drizzle). Sie liefert:
Benutzerverwaltung (scrypt-Hashes, Bearer-Sessions, nur SHA-256 des Tokens gespeichert), Räume/Kanäle (öffentlich/privat mit Passcode),
Moderation (Stummschalten, Entfernen, Raum löschen), Signalisierung für WebRTC (Offer/Answer/ICE/PTT über Long-Polling),
ICE-Konfiguration (STUN, TURN mit kurzlebigen HMAC-Zugangsdaten), Diagnose (`/api/health`, `/api/diagnostics`)
und den Web-Client (`/client/index.html`, identisch mit den Android-Assets).

## Start

```bash
cp env.example .env        # Werte anpassen (DATABASE_URL, optional STUN/TURN)
npm ci
set -a; . ./.env; set +a
npx drizzle-kit push --force   # Tabellen anlegen
npm run build && npx next start -p 3000
```
Oder: `docker compose up --build` (mit `--profile turn` zusätzlich coturn). **TLS** über einen Reverse-Proxy ist für die Android-App Pflicht.

## API (alle JSON, `Authorization: Bearer <token>`)

| Methode/Pfad | Zweck |
|---|---|
| POST `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`; GET `/api/auth/me` | Konten & Sitzungen (Rate-Limit) |
| GET/POST `/api/rooms` (`?name=` Suche), DELETE `/api/rooms/:id` | Räume |
| POST `/api/rooms/:id/join` / `leave` | Beitritt (Passcode bei privaten Räumen), liefert Mitglieder, Cursor, ICE-Server |
| GET `/api/rooms/:id/events?after=&mv=` | Long-Poll (Signale + Mitgliederänderungen, zugleich Presence-Heartbeat) |
| POST `/api/rooms/:id/signal` | offer/answer/ice (an einen Teilnehmer), ptt (an alle) |
| POST `/api/rooms/:id/moderate` | kick/mute/unmute (nur Besitzer) |
| GET `/api/ice`, `/api/diagnostics`, `/api/health` | ICE, Diagnose, Healthcheck |

## Tests

```bash
BASE_URL=http://localhost:3000 node scripts/integration-test.mjs     # 15 API-Prüfungen
# WebRTC-Medienfluss (benötigt: npm i @roamhq/wrtc in einem Hilfsordner)
WRTC_DIR=/tmp/wrtc BASE_URL=http://localhost:3000 node scripts/webrtc-e2e.mjs
# Browser-UI (benötigt: playwright + chromium in einem Hilfsordner)
PW_DIR=/tmp/pw BASE_URL=http://localhost:3000 node scripts/ui-e2e.mjs
```

## Grenzen
Presence verfällt nach 30 s ohne Poll. Full-Mesh begrenzt Räume auf 8 Teilnehmer. Rate-Limiter und Pub/Sub sind prozesslokal bzw. DB-basiert;
für große Installationen wäre ein SFU/WebSocket-Gateway nötig. Moderations-Stummschaltung wird serverseitig für PTT-Signale erzwungen, das Audio selbst fließt Peer-to-Peer.
