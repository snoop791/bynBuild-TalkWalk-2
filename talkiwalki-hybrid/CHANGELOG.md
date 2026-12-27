# Changelog

## 0.1.0 – Erste lauffähige Version (Phasen 1–3 umgesetzt, 4–5 teilweise, 6 teilweise)

### Neue Funktionen
* Android-App (Kotlin, minSdk 26, targetSdk 34) mit abgesicherter WebView-Oberfläche (HTML/CSS/JS), Premium-Dark-Design, Smartphone und Tablet.
* Native JSON-Bridge mit Allow-List und Validierung; Berechtigungsverwaltung pro Funktionsgruppe.
* AudioEngine (AudioRecord/AudioTrack, 16 kHz mono PCM, halbduplex, Audiofokus, Pufferbegrenzung) und PTT-Controller mit Sicherheits-Timer.
* Bluetooth-Classic-Transport (RFCOMM) mit Suche, Verbinden, Trennen, Heartbeat und Wiederverbindung.
* Wi-Fi-Direct-Transport (Peer-Suche, Gruppenaufbau, TCP-Audio) – experimentell.
* Online-Modus: Backend (Konten, Räume, private Räume mit Passcode, Moderation, Signalisierung, ICE-Konfiguration inkl. TURN-REST-Zugangsdaten) und WebRTC-Mesh-Audio.
* Externe Funkgeräte: Erkennung (Bluetooth/USB), Kompatibilitätsprüfung, Diagnose; Profil-Registry (leer).
* Foreground-Service nur während aktiver Sitzung, Keystore-verschlüsselte Sitzungsspeicherung.
* Internationalisierung: de, en, ar (RTL), dynamischer Wechsel, modulare Sprachdateien.
* GitHub-Actions-Workflow (Unit-Tests, Debug-APK, optional Release, Backend-Integrationstest).

### Fehlerkorrekturen
* Kein veraltetes SDK-Paket `tools` mehr; explizite SDK-Pakete.
* Keine rekursiven Callback-Typen; alle aufgerufenen Methoden gegen Klassendefinitionen durch Kompilierung geprüft.
* UI: Navigationsverlauf nach Verlassen eines Raums, CSP-konforme Styles, Layout-Überlauf im Kommunikationsbildschirm.

### Änderungen an der Architektur
* Online-Audio läuft per WebRTC in der WebView (kein natives WebRTC-SDK); `OnlineTransport` liefert Netzwerkstatus und Backend-Check.
* Signalisierung per HTTP-Long-Polling auf PostgreSQL-Basis statt WebSocket (einfacher zu betreiben, horizontal skalierbar).

### Bekannte Einschränkungen
Siehe README → Bekannte Einschränkungen. Insbesondere: keine Gerätetests für Bluetooth/Wi-Fi Direct/native Audio; kein Funkgerätemodell unterstützt.

### Testergebnisse
* Gradle: `testDebugUnitTest` 8/8, `assembleDebug` erfolgreich.
* `node --test tests/`: 5/5.
* Backend-Integrationstest: 15/15. WebRTC-Medienfluss-Test: bestanden. Browser-UI-Test: bestanden.
* Nicht getestet: echte Android-Geräte.
