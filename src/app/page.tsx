import { count } from "drizzle-orm";
import { db } from "@/db";
import { rooms, users } from "@/db/schema";
import { stunUrls, turnConfigured } from "@/lib/server/ice";

export const dynamic = "force-dynamic";

type Row = { name: string; badges: { label: string; tone: "info" | "ok" | "warn" | "bad" }[]; note: string };

const tone = {
  info: "border-violet-500/40 text-violet-200",
  ok: "border-emerald-500/40 text-emerald-300",
  warn: "border-amber-500/40 text-amber-300",
  bad: "border-rose-500/40 text-rose-300",
};

const rows: Row[] = [
  { name: "Android-Build (Gradle)", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "GETESTET", tone: "ok" }], note: "Debug-APK gebaut, 8 Unit-Tests grün (lokal in der Entwicklungsumgebung). GitHub-Actions-Workflow vorhanden, noch nicht auf einem GitHub-Runner gelaufen." },
  { name: "Backend: Konten, Räume, Signalisierung", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "GETESTET", tone: "ok" }, { label: "BACKEND ERFORDERLICH", tone: "warn" }], note: "REST + Long-Polling auf Next.js/PostgreSQL. Durch automatisierten Integrationstest (scripts/integration-test.mjs) geprüft." },
  { name: "WebRTC-Audio (Online-Modus)", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "BACKEND ERFORDERLICH", tone: "warn" }], note: "Mesh-WebRTC im Web-Client und in der Android-WebView. Echte Audioübertragung zwischen zwei Geräten wurde noch nicht verifiziert." },
  { name: "Audioengine & Push-to-Talk (nativ)", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "GERÄTEABHÄNGIG", tone: "warn" }], note: "AudioRecord/AudioTrack, 16 kHz Mono PCM. Kompiliert; Pegelberechnung per Unit-Test. Nicht auf echten Geräten getestet." },
  { name: "Bluetooth Classic (RFCOMM)", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "GERÄTEABHÄNGIG", tone: "warn" }], note: "Benötigt zwei Android-Geräte. Nicht auf echten Geräten getestet." },
  { name: "Wi-Fi Direct", badges: [{ label: "IMPLEMENTIERT", tone: "info" }, { label: "GERÄTEABHÄNGIG", tone: "warn" }], note: "Experimentell, nicht auf echten Geräten getestet – daher nicht als fertig gekennzeichnet." },
  { name: "Externe Funkgeräte (Bluetooth/USB)", badges: [{ label: "Erkennung: IMPLEMENTIERT", tone: "info" }, { label: "Verbinden: NOCH NICHT IMPLEMENTIERT", tone: "bad" }], note: "Kein Funkgerätemodell besitzt bisher ein verifiziertes, dokumentiertes Protokoll. Die Profil-Registry ist bewusst leer." },
];

async function stats() {
  try {
    const [u] = await db.select({ n: count() }).from(users);
    const [r] = await db.select({ n: count() }).from(rooms);
    return { ok: true, users: u.n, rooms: r.n };
  } catch {
    return { ok: false, users: 0, rooms: 0 };
  }
}

export default async function Home() {
  const s = await stats();
  return (
    <main className="mx-auto max-w-5xl px-5 py-10">
      <header className="mb-10 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <div className="grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-700 text-3xl shadow-lg shadow-violet-900/50">🎙️</div>
        <div>
          <h1 className="text-3xl font-bold">Talki<span className="text-violet-400">Walki</span> <span className="text-base font-medium text-slate-400">Hybrid</span></h1>
          <p className="text-slate-400">Backend, Web-Client und ehrlicher Projektstatus der Android-Walkie-Talkie-Plattform</p>
        </div>
      </header>

      <section className="mb-8 grid gap-4 sm:grid-cols-3">
        <a href="/client/index.html" className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-[#1b2440] to-[#151c32] p-5 transition hover:border-violet-400">
          <h2 className="mb-1 text-lg font-semibold">Web-Client öffnen →</h2>
          <p className="text-sm text-slate-400">Dieselbe Oberfläche wie in der Android-App. Online-Modus mit echtem WebRTC-Audio (Mikrofon im Browser erforderlich).</p>
        </a>
        <a href="/downloads/talkiwalki-hybrid-debug.apk" className="rounded-2xl border border-slate-700 bg-[#151c32] p-5 transition hover:border-violet-400">
          <h2 className="mb-1 text-lg font-semibold">Debug-APK ⬇</h2>
          <p className="text-sm text-slate-400">Echte, gebaute Debug-APK (Android 8+). Zum Testen per Sideload; nicht signiert für den Store.</p>
        </a>
        <a href="/downloads/talkiwalki-hybrid-source.zip" className="rounded-2xl border border-slate-700 bg-[#151c32] p-5 transition hover:border-violet-400">
          <h2 className="mb-1 text-lg font-semibold">GitHub-Projekt (ZIP) ⬇</h2>
          <p className="text-sm text-slate-400">Android-Quellcode, Gradle-Wrapper, Workflow, Backend, Tests, README, CHANGELOG.</p>
        </a>
      </section>

      <section className="mb-8 rounded-2xl border border-slate-700 bg-[#151c32] p-5">
        <h2 className="mb-3 text-lg font-semibold">Server-Diagnose</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-slate-400">Datenbank</dt><dd className={s.ok ? "text-emerald-300" : "text-rose-300"}>{s.ok ? "verbunden" : "Fehler"}</dd></div>
          <div><dt className="text-slate-400">Konten / Räume</dt><dd>{s.users} / {s.rooms}</dd></div>
          <div><dt className="text-slate-400">STUN-Server</dt><dd>{stunUrls().length} konfiguriert</dd></div>
          <div><dt className="text-slate-400">TURN-Server</dt><dd className={turnConfigured() ? "text-emerald-300" : "text-amber-300"}>{turnConfigured() ? "konfiguriert" : "nicht konfiguriert"}</dd></div>
        </dl>
        {!turnConfigured() && (
          <p className="mt-3 text-sm text-amber-300/90">Ohne TURN-Server funktionieren Verbindungen nur, wenn direkter Peer-to-Peer-Aufbau möglich ist (nicht in jedem Mobilfunk-/Firmennetz). Einrichtung: README → Backend.</p>
        )}
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-semibold">Funktionsstatus (ehrlich)</h2>
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.name} className="rounded-2xl border border-slate-700 bg-[#151c32] p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.name}</span>
                {r.badges.map((b) => (
                  <span key={b.label} className={`rounded-full border px-2.5 py-0.5 text-xs ${tone[b.tone]}`}>{b.label}</span>
                ))}
              </div>
              <p className="text-sm text-slate-400">{r.note}</p>
            </li>
          ))}
        </ul>
      </section>

      <footer className="text-sm text-slate-500">
        Keine Demo-Funktionen: Was nicht nachweislich getestet wurde, ist nicht als „getestet“ markiert. API-Endpunkte: <code>/api/health</code>, <code>/api/diagnostics</code>, <code>/api/auth/*</code>, <code>/api/rooms/*</code>.
      </footer>
    </main>
  );
}
