# Funkgeräteprofile hinzufügen

Ein Modell darf nur aufgenommen werden, wenn
1. der Hersteller eine öffentliche Protokolldokumentation oder ein offizielles SDK bereitstellt,
2. das Gerät und die Betriebsart im Einsatzland zulässig sind (keine freie Frequenz-/Leistungskonfiguration über die App),
3. Verbindung, Senden und Empfangen mit echter Hardware getestet wurden.

Schritte: `RadioProfile` implementieren (`id`, `displayName`, `link`, `documentation`, `matches(info)` anhand fester Kennungen wie USB-VID/PID
oder Bluetooth-UUID, `open(...)` → `RadioSession`), in `RadioProfiles.all` eintragen, Tests ergänzen, `docs/FEATURE_STATUS.md` aktualisieren.
Die Diagnose-Ausgabe im Funkgeräte-Bildschirm liefert die benötigten Kennungen.
