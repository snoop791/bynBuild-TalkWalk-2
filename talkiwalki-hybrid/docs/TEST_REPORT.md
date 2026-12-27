# Abschlusskontrolle (ehrliche Antworten)

| Frage | Antwort |
|---|---|
| Android-Projekt vollständig? | Ja (Gradle, Manifest, Kotlin, Assets, Ressourcen, Tests). |
| Gradle Wrapper vorhanden? | Ja (8.7, `gradle-wrapper.jar` aus dem offiziellen Gradle-Repository), lokal benutzt. |
| SDK-Konfiguration korrekt? | compileSdk/targetSdk 34, minSdk 26, JDK 17; lokal mit SDK 34 / Build-Tools 34.0.0 gebaut. |
| Kompilieren alle Kotlin-Dateien? | Ja – `assembleDebug` erfolgreich (1 Compiler-Warnung beseitigt/unkritisch). |
| Alle aufgerufenen Methoden vorhanden? | Ja, durch erfolgreiche Kompilierung belegt. |
| Zyklische Initialisierung? | Keine; `AppContainer` mit fester Reihenfolge und `init`-Verdrahtung. |
| Funktioniert die Audioengine? | Kompiliert; Pegelberechnung getestet. Aufnahme/Wiedergabe **nicht** auf Gerät getestet. |
| Bluetooth vollständig implementiert? | Implementiert (Suche, Verbinden, Trennen, Wiederverbindung, Audio); **nicht auf Geräten getestet**. |
| PTT tatsächlich funktionsfähig? | Online: im Browser getestet (UI + Medienfluss). Nativ: nicht auf Gerät getestet. |
| Online-Modus mit echtem Backend? | Ja; Backend läuft real gegen PostgreSQL, 15 API-Prüfungen + WebRTC-Medientest bestanden. Android-WebView-Mikrofon ungetestet. |
| Wi-Fi Direct vollständig? | Implementiert, experimentell, ungetestet – nicht als fertig deklariert. |
| USB-/Bluetooth-Funkgeräte unterstützt? | Nein, kein Modell. Erkennung/Diagnose vorhanden. |
| Funktionieren die Sprachdateien? | Ja (Konsistenztest, Browser-Wechsel inkl. RTL). |
| GitHub-Actions korrekt? | Syntaktisch und inhaltlich nach den lokalen Befehlen aufgebaut; **noch nicht auf GitHub ausgeführt**. |
| APK erfolgreich gebaut? | Ja, Debug-APK lokal. |
| Auf echten Geräten getestet? | **Nichts.** |
