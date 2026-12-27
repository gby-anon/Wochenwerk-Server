# Wochenwerk – datensatzbasierter Serverbetrieb

Diese Fassung ersetzt den bisherigen Haushalts-Snapshot durch einzelne SQLite-Datensätze.

## Datenmodell

`records` enthält je Datensatz eine Zeile mit `kind`, `id`, `revision`, `payload` und `deleted`. Gelöschte Datensätze bleiben als Tombstones erhalten, damit eine spätere Neuanlage nicht versehentlich eine alte Revision wiederverwendet. `change_log` liefert fortlaufende Änderungsnummern für SSE-Benachrichtigungen.

## API

- `GET /api/records`: aktueller Bestand
- `GET /api/records/:kind/:id`: einzelnen Datensatz lesen
- `PUT /api/records/:kind/:id`: Datensatz mit `expectedRevision` schreiben
- `DELETE /api/records/:kind/:id`: Datensatz mit `expectedRevision` löschen
- `POST /api/bootstrap`: einmalige Initialisierung eines vollständig leeren Bestands
- `GET /api/events`: SSE-Benachrichtigungen ohne Nutzdaten

Zulässige kinds: `appointments`, `series`, `cards`, `people`, `settings`.

## Konfliktverhalten

Schreibzugriffe verwenden optimistische Versionsprüfung. Bei abweichender Revision antwortet die API mit HTTP 409. Der Client überschreibt den Serverdatensatz in diesem Fall nicht automatisch; der Konflikt wird in der Browserkonsole protokolliert und muss geprüft werden. Es gibt in dieser Fassung noch keine interaktive Konfliktauflösung.

## Migration

Beim Serverstart wird eine vorhandene Tabelle `household_state` aus dem vorherigen Snapshot-Prototyp einmalig in die Datensatztabelle migriert, sofern `records` noch leer ist. Die Migration läuft in einer SQLite-Transaktion.

## Betrieb

Die SQLite-Datei liegt unter `DATA_DIR/wochenwerk.sqlite`. WAL-Modus ist aktiviert. `data/` darf nicht in Git eingecheckt oder bei Updates überschrieben werden.

## Prüfstatus

Die HTTP-API wurde lokal mit Bootstrap, Lesen, Schreiben und Löschen geprüft. Ein vollständiger Frontend-Typecheck, Build und die bestehenden Vitest-/Playwright-Tests konnten in der Erstellungsumgebung nicht abgeschlossen werden; vor einem produktiven Rollout müssen sie lokal mit der unterstützten Node-Version ausgeführt werden.
