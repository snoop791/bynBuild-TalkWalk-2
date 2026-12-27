# TalkiWalki Hybrid

Android-Walkie-Talkie-Plattform mit drei unabhängigen Kommunikationsbereichen in **einer** Oberfläche:

| Bereich | Transport | Status |
|---|---|---|
| **Online** | WebRTC (Mesh-Audio) + Signalisierungs-Backend (REST/Long-Poll, PostgreSQL), STUN/TURN | IMPLEMENTIERT · Backend GETESTET · BACKEND ERFORDERLICH |
| **Offline** | Bluetooth Classic (RFCOMM) und Wi-Fi Direct, PCM 16 kHz mono | IMPLEMENTIERT · GERÄTEABHÄNGIG · **nicht auf echten Geräten getestet** |
| **Externe Funkgeräte** | Bluetooth / USB, modulare Profile | Erkennung & Diagnose IMPLEMENTIERT · Verbinden **NOCH NICHT IMPLEMENTIERT** (kein verifiziertes Modell) |

Es gibt keine simulierten Verbindungen und keine erfundenen Statusanzeigen. Der vollständige, ehrliche Status steht in
[`docs/FEATURE_STATUS.md`](docs/FEATURE_STATUS.md) und im Status-Bildschirm der App.

## Architektur

```
app/src/main/java/com/talkiwalki/hybrid/
  MainActivity.kt, TalkiApp.kt (AppContainer: explizite, zyklenfreie Verdrahtung)
  core/       AudioEngine, PttController, ConnectionManager, Diagnostics, EventHub
  transport/  TransportInterface, FramedConnection (Wire-Protokoll), BluetoothTransport,
              WifiDirectTransport, OnlineTransport (Netzwerkstatus + Backend-Check)
  radio/      RadioManager, RadioDevice/RadioProfile (Registry bewusst leer), Bluetooth-/UsbRadioAdapter
  service/    ForegroundAudioService (läuft nur während aktiver Sitzung)
  security/   PermissionManager, SessionManager (Android-Keystore, AES-GCM), Validation
  data/       SettingsRepository, ConnectionRepository
  ui/         WebViewManager (abgesicherte WebView), NativeBridge (einziger JS-Zugang)
app/src/main/assets/   index.html, css/, js/ (i18n, bridge, api, ptt, online/WebRTC, app), locales/ (de, en, ar)
backend/               Signalisierungs-Backend (Next.js + PostgreSQL), Docker, Integrationstests
.github/workflows/build.yml
```

* **Audioengine** (`AudioEngine.kt`): AudioRecord/AudioTrack, 16 kHz/mono/PCM16, 20-ms-Frames, Lebenszyklus
  `initialize → startCapture | startReceive/play → stop → release`, halbduplex (nie Aufnahme und Wiedergabe gleichzeitig),
  Audiofokus, Geräteänderungen, Pufferüberlauf (älteste Frames werden verworfen), Freigabe bei Fehlern/Abbruch/App-Ende.
  Sie ist unabhängig von Bluetooth/WebRTC.
* **Push-to-Talk**: gedrückt halten = senden; Sicherheits-Timer (60 s), Freigabe bei Touch-Abbruch, Fokusverlust,
  App-Hintergrund, Verbindungsverlust. Sender/Empfänger sind über `FrameSender` entkoppelt.
* **Wire-Protokoll** (`FramedConnection`): `[Typ 1B][Länge 2B][Payload]`, Typen AUDIO/PTT/PING, Längen- und Typprüfung,
  Heartbeat (Timeout 10 s), automatische Wiederverbindung mit Backoff (max. 5 Versuche).
* **Bridge**: ein einziger Eintrag `TalkiNative.postMessage(json)`; Größenlimit, JSON-Parsing, Allow-List der Nachrichtentypen,
  Feldvalidierung. WebView lädt ausschließlich gebündelte Assets (`WebViewAssetLoader`), blockiert fremde Navigation,
  kein Datei-/Content-Zugriff, kein Mixed Content, Mikrofon nur für den eigenen Ursprung.
* Kotlin-Hinweis: Callbacks sind explizite Interfaces; Abhängigkeiten werden in `AppContainer` in fester Reihenfolge erzeugt,
  Rückreferenzen im `init`-Block gesetzt (keine rekursive Typinferenz, keine zyklischen Property-Initialisierungen).

## Voraussetzungen

* JDK 17, Android SDK 34 (Platform + Build-Tools 34.0.0), Gradle-Wrapper liegt bei (Gradle 8.7, AGP 8.5.2, Kotlin 1.9.24)
* Gerät: Android 8.0+ (API 26). Für Offline-Modi zwei Geräte.
* Backend: Node.js 22 und PostgreSQL 14+ (oder Docker)

## Build

```bash
export ANDROID_HOME=/pfad/zum/android-sdk
./gradlew --no-daemon clean testDebugUnitTest assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
node --test tests/        # Sprachdateien-Konsistenz
```

Release-APK: `./gradlew assembleRelease`. Signiert wird nur, wenn `TALKIWALKI_KEYSTORE_PATH`, `TALKIWALKI_KEYSTORE_PASSWORD`,
`TALKIWALKI_KEY_ALIAS`, `TALKIWALKI_KEY_PASSWORD` als Umgebungsvariablen gesetzt sind – nie im Quellcode.

## GitHub Actions

`.github/workflows/build.yml` läuft bei Push, Pull Request und manuell (`workflow_dispatch`, optional mit Release-Build):
JDK 17 → `android-actions/setup-android@v3` (explizit `platform-tools platforms;android-34 build-tools;34.0.0`,
**ohne** das veraltete Paket `tools`) → `gradle/actions/setup-gradle@v4` → `clean`, `testDebugUnitTest`, `assembleDebug` →
Upload der APK als Artifact `talkiwalki-debug-apk`. Zusätzliche Jobs: Sprachdateien-Test und Backend-Build mit Integrationstest
(PostgreSQL-Service). **APK-Download:** Actions → gewünschter Lauf → *Artifacts*. (Es gibt keinen festen Download-Link.)

## Backend einrichten (Online-Modus)

Siehe [`backend/README.md`](backend/README.md). Kurzfassung: PostgreSQL bereitstellen, `.env` aus `env.example` anlegen,
`npx drizzle-kit push`, `npm run build && npx next start`, **TLS-Reverse-Proxy davor** (die App akzeptiert nur `https`;
Debug-Builds zusätzlich `http://10.0.2.2` / `localhost`). In der App: Einstellungen → Serveradresse → „Serververbindung testen“.
Ohne eingerichtetes Backend ist der Online-Modus nicht nutzbar und wird auch nicht als funktionsfähig dargestellt.

* **STUN** ist konfigurierbar (`STUN_URLS`, Standard: ein öffentlicher kostenloser STUN-Server).
* **TURN** ist für viele Mobilfunk-/Firmennetze nötig: `TURN_URLS` + `TURN_SECRET` (coturn `use-auth-secret`, kurzlebige Zugangsdaten)
  oder statisch `TURN_USERNAME`/`TURN_CREDENTIAL`. `docker-compose.yml` enthält ein optionales coturn-Profil.
* Räume sind auf 8 Teilnehmer begrenzt (Full-Mesh-WebRTC). Moderation (Stummschalten/Entfernen) setzt der Server durch,
  Stummschaltung wirkt zusätzlich kooperativ im Client (ohne SFU kann ein manipulierter Client sie umgehen).

## Berechtigungen

| Berechtigung | Zweck | Wann angefragt |
|---|---|---|
| `RECORD_AUDIO` | Sprechen | beim Öffnen einer Kommunikation / Online-Beitritt |
| `BLUETOOTH_CONNECT`, `BLUETOOTH_SCAN` (Android 12+), sonst `ACCESS_FINE_LOCATION` | Geräte suchen/verbinden | im Offline- und Funkgeräte-Bildschirm |
| `NEARBY_WIFI_DEVICES` (13+), sonst `ACCESS_FINE_LOCATION` | Wi-Fi Direct | im Wi-Fi-Direct-Tab |
| `POST_NOTIFICATIONS` | Sitzungsanzeige | vor Sitzungsbeginn |
| `FOREGROUND_SERVICE_*` | Dienst während aktiver Sitzung | automatisch (normale Berechtigung) |
| `INTERNET`, `ACCESS_NETWORK_STATE` | Online-Modus, Netzwerkstatus | – |

Das Mikrofon wird nur nach erteilter Berechtigung benutzt; die Oberfläche zeigt „Mikrofon AKTIV“, solange gesendet wird.

## Bluetooth-Kompatibilität

Beide Geräte brauchen TalkiWalki. Ein Gerät wählt „Auf Verbindung warten“ (RFCOMM-Server mit fester App-UUID), das andere sucht und
verbindet. Rohes PCM benötigt ~256 kbit/s; auf schwachen Verbindungen sind Aussetzer möglich (kein Codec in dieser Version).

## USB-/Bluetooth-Funkgeräte

Bluetooth oder USB allein bedeutet **keine** Kompatibilität. Ein Modell wird erst unterstützt, wenn eine dokumentierte Schnittstelle
(Protokoll oder offizielles SDK) als `RadioProfile` umgesetzt und geprüft wurde und der Betrieb rechtlich zulässig ist. Die Registry
`RadioProfiles.all` ist daher **leer**; Geräte werden nur mit Kennungen (VID/PID, Klassen, UUIDs) und Diagnose aufgelistet und als
„nicht unterstützt“ markiert. Anleitung: [`docs/RADIO_PROFILES.md`](docs/RADIO_PROFILES.md). Die App bietet keine Frequenzkonfiguration.

## Tests

| Test | Befehl | Ergebnis (Entwicklungsumgebung) |
|---|---|---|
| Kotlin-Kompilierung + 8 Unit-Tests | `./gradlew testDebugUnitTest assembleDebug` | bestanden |
| Sprachdateien (de/en/ar Schlüssel, Platzhalter, Schlüsselverwendung) | `node --test tests/` | 5/5 bestanden |
| Backend-API (15 Prüfungen: Auth, Räume, Signalisierung, Moderation, CORS) | `node backend/scripts/integration-test.mjs` | bestanden |
| WebRTC-Medienfluss (zwei Peers über echtes Backend, echte Audiosamples, PTT stumm/aktiv) | `backend/scripts/webrtc-e2e.mjs` | bestanden |
| Browser-UI (2× Chromium mit Fake-Mikrofon: Registrierung, Raum, WebRTC, PTT, Moderation, RTL) | `backend/scripts/ui-e2e.mjs` | bestanden |
| Bluetooth, Wi-Fi Direct, native Audioengine, Foreground-Service, WebView-Mikrofon | – | **nicht auf echten Geräten getestet** |

## Bekannte Einschränkungen

* Keine Geräte-Tests für Bluetooth, Wi-Fi Direct, native Audioaufnahme/-wiedergabe, Foreground-Service und WebView-Mikrofon.
* Der Online-Modus braucht ein selbst betriebenes Backend; Signalisierung per Long-Polling (~0,5 s Latenz) statt WebSocket.
* Online-Audio läuft in der WebView; im Hintergrund bleibt sie über den Foreground-Service aktiv, Android-Hersteller-Energiesparmodi
  können dennoch eingreifen.
* Rohes PCM ohne Kompression im Offline-Modus; Bluetooth-A2DP/SCO-Headset-Routing nutzt das Android-Standardrouting.
* Wi-Fi Direct ist experimentell. Funkgeräte: kein Modell unterstützt.
* Release-APK ist ohne Signatur-Secrets unsigniert.

## Fehlerbehebung

| Problem | Ursache / Lösung |
|---|---|
| `Failed to find package 'tools'` | veraltetes SDK-Paket – im Workflow nicht mehr angefordert |
| Kotlin „recursive problem“, „Unresolved reference startReceive/play“ | durch explizite Interfaces/Typen und geprüfte Methodennamen (`AudioEngine.startReceive/play/stopReceive`) behoben; Build kompiliert |
| Online: „Netzwerkfehler“ | Serveradresse muss `https://` sein; „Serververbindung testen“ nutzen; CORS-Ursprung `https://appassets.androidplatform.net` ist standardmäßig erlaubt |
| Online: kein Ton | TURN konfigurieren (`TURN_URLS`, `TURN_SECRET`); Mikrofonberechtigung prüfen |
| Bluetooth findet nichts | Berechtigungen „Geräte in der Nähe“, Bluetooth an, andere Seite auf „Auf Verbindung warten“ |

Siehe auch `CHANGELOG.md`, `docs/FEATURE_STATUS.md`, `docs/TEST_REPORT.md`.
