# Funktionsstatus (ehrlich)

Legende: IMPLEMENTIERT · GETESTET · GERÄTEABHÄNGIG · BACKEND ERFORDERLICH · NOCH NICHT IMPLEMENTIERT.
„GETESTET“ steht nur, wo ein Test tatsächlich gelaufen ist.

| Funktion | Status | Nachweis / Anmerkung |
|---|---|---|
| Android-Projekt, Gradle-Wrapper, Debug-APK | IMPLEMENTIERT, GETESTET | `assembleDebug` lokal erfolgreich |
| GitHub-Actions-Workflow | IMPLEMENTIERT | auf GitHub-Runner noch nicht ausgeführt |
| Sprachdateien de/en/ar, RTL | IMPLEMENTIERT, GETESTET | Schlüsseltest + Browser-Test (RTL-Umschaltung) |
| JS-Bridge-Validierung | IMPLEMENTIERT, GETESTET | Unit-Tests der Validierungsregeln |
| Backend (Konten, Räume, Signalisierung, Moderation) | IMPLEMENTIERT, GETESTET, BACKEND ERFORDERLICH | 15 API-Prüfungen |
| WebRTC-Audio (Protokoll/Medienfluss) | IMPLEMENTIERT, GETESTET | Node-WebRTC-Peers über das Backend, echte Samples |
| WebRTC-UI im Browser | IMPLEMENTIERT, GETESTET | 2× Chromium, Fake-Mikrofon |
| WebRTC in Android-WebView | IMPLEMENTIERT, GERÄTEABHÄNGIG | nicht auf Gerät getestet |
| TURN | IMPLEMENTIERT, BACKEND ERFORDERLICH | nicht gegen echten coturn getestet |
| AudioEngine / PTT (nativ) | IMPLEMENTIERT, GERÄTEABHÄNGIG | nur Pegelberechnung unit-getestet |
| Bluetooth Classic RFCOMM | IMPLEMENTIERT, GERÄTEABHÄNGIG | nicht auf Geräten getestet |
| Wi-Fi Direct | IMPLEMENTIERT (experimentell), GERÄTEABHÄNGIG | nicht auf Geräten getestet |
| Foreground-Service | IMPLEMENTIERT, GERÄTEABHÄNGIG | nicht auf Gerät getestet |
| Funkgeräte: Erkennung/Diagnose | IMPLEMENTIERT, GERÄTEABHÄNGIG | – |
| Funkgeräte: Verbinden/Audio | NOCH NICHT IMPLEMENTIERT | kein Modell mit dokumentierter Schnittstelle |
