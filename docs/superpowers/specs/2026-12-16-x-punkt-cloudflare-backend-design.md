# X-Punkt – Neues Backend auf Cloudflare mit Admin-Seite

## Absicht

Die App fühlt sich langsam an. Jede Anfrage an das heutige Google-Apps-Script-Backend kostet allein durch den Start des Skripts und eine Weiterleitung etwa 0,5–2 s, dazu kommen mehrere komplette Lesevorgänge im Sheet. Das lässt sich im Apps Script nicht grundsätzlich beheben.

Das Backend zieht deshalb zu Cloudflare um: Ein Worker beantwortet die Anfragen, die Daten liegen in der Datenbank D1. Ziel sind Antwortzeiten von etwa 0,05–0,2 s.

Weil damit das Google Sheet als Verwaltungsoberfläche wegfällt, bekommt der Betreiber (einziger Admin) eine **Admin-Seite in der App**.

Für die Freunde ändert sich nichts außer der Geschwindigkeit: gleiche Adresse, gleiches Aussehen, gleiche Logins.

## Ziele

- Alle heutigen Funktionen verhalten sich exakt wie bisher, mit gleichen Regeln und gleichen Fehlercodes:
  - Login
  - Kategorien mit Emoji
  - Punkte vergeben, bestätigen, ablehnen, zurückziehen
  - Rangliste und Verlauf
  - Beweisbilder (max. 5 pro Punkt, JPEG, nur eigene löschen)
- Spürbar schneller: Ziel unter 0,3 s pro Anfrage aus Deutschland, gemessen im Browser.
- Admin-Seite mit allem, was heute im Sheet gemacht wird (siehe unten).
- Einmaliger Umzug aller bestehenden Daten, inklusive Beweisbildern aus Drive.
  - Bestehende Passwörter und Anmeldungen bleiben gültig; niemand muss sich neu einloggen.
- Server-Updates gehen wie die App automatisch live, nach Push auf `main` (GitHub Actions).
- Kostenlos: Cloudflare-Gratis-Tarif, **ohne hinterlegte Kreditkarte**.

## Nicht-Ziele

- Kein neues Aussehen und keine neuen Funktionen für normale Nutzer.
- Keine weiteren Admins und keine Rollenverwaltung.
- Kein Löschen oder Umbenennen von Personen. Heute „besser nicht“, weil Punkte am Namen hängen.
- Kein Weiterbetrieb des alten Backends nach dem Umzug. Sheet und Drive bleiben nur als Sicherung liegen.
- Kein eigener Backup-Mechanismus über das hinaus, was D1 mitbringt.

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch läuft)

- Jemand muss sich nach dem Umzug neu einloggen, oder ein Passwort funktioniert nicht mehr.
- Punkte, Kategorien oder Bilder gehen beim Umzug verloren, auch solche, die während des Umzugs vergeben werden.
- Ein normaler Nutzer kann Admin-Aktionen auslösen.
- Der Betrieb verlangt eine Kreditkarte oder kostet laufend Geld.
- Die Regeln weichen still von heute ab, z. B. kann ein Punkt doppelt bestätigt werden oder es entstehen mehr als 5 Bilder pro Punkt.

## Rahmenbedingungen

- **Frontend:** bleibt Vanilla-ES-Module auf GitHub Pages. Nur `app/config.js` (`API_URL`) zeigt auf den Worker.
  - Das Request-Format bleibt: `POST` mit JSON im Body, `{ action, token, ... }`; Antwort `{ ok, data | error }`.
- **Cloudflare-Gratis-Tarif:** Workers mit 100.000 Anfragen pro Tag. D1 mit 500 MB Speicher pro Datenbank (5 GB pro Konto), 5 Mio. gelesenen Zeilen pro Tag und 100.000 geschriebenen Zeilen pro Tag.
  - R2 (Dateispeicher) scheidet aus, weil es eine Zahlungsmethode verlangt.
  - Die Lese-Last soll auch bei ca. 10 Personen und 10.000 Punkten weit unter dem Tageslimit bleiben. Also gezielte Abfragen, kein komplettes Tabellenlesen pro Anfrage.
- **D1-Grenzen:**
  - max. 100 KB pro SQL-Anweisung, max. 2 MB pro Wert bzw. Zeile;
  - Werte (vor allem Bilder) also immer als gebundene Parameter, nie im SQL-Text.
  - Ein Beweisbild ist heute max. 700.000 Base64-Zeichen, also ca. 525 KB.
- **Bilder:** liegen als BLOB (oder Base64-Text, Wahl des Builders) in einer eigenen D1-Tabelle. Bild und Metadaten werden gemeinsam angelegt und gemeinsam gelöscht.
  - Workers KV wurde verworfen: nur 1.000 Schreibvorgänge pro Tag, und neue Werte sind bis zu 60 s nicht überall sichtbar.
- **Passwörter:** gleiches Verfahren wie heute: `sha256(salt + ':' + passwort)` als Hex, Salt pro Person. Nur so bleiben die migrierten Hashes gültig.
  - Tokens werden 1:1 übernommen, damit eingeloggte Geräte eingeloggt bleiben.
- **Gleichzeitigkeit:** Was heute der globale Lock schützt, muss auch bei parallelen Anfragen gelten:
  - genau eine Entscheidung pro Punkt;
  - max. 5 Bilder pro Punkt;
  - keine doppelten Kategorienamen, Groß-/Kleinschreibung egal.
  - Umsetzung über bedingte SQL-Anweisungen, Transaktionen bzw. `batch` oder Unique-Indizes; nicht über „erst lesen, dann schreiben“.
- **Tests:** `npm test` (node:test) bleibt der Weg; alle Regeln bleiben durch Tests abgedeckt.
  - Der lokale Dev-Server (`npm run dev`, Seed-Nutzer Anna/Ben/Carla mit Passwort „test“) funktioniert weiter, ohne Cloudflare-Account.
- **Veröffentlichen:** GitHub-Actions-Workflow deployt den Worker und wendet D1-Migrationen an, bei Push auf `main`.
  - Zugangsdaten als GitHub-Secrets: Cloudflare-API-Token und Account-ID. Das README sagt dem Betreiber genau, wo er sie anlegt.
- **Sicherung:** D1 „Time Travel“ stellt im Gratis-Tarif die letzten 7 Tage wieder her. Im README dokumentieren.

## Ansätze

1. **Cloudflare Worker, der weiter ins Google Sheet schreibt** (Sheets-API, Bilder in Drive)
   - Vorteil: Das Sheet bliebe die Verwaltung.
   - Nachteil: nur ca. 0,3–0,6 s; fummelige Einrichtung mit Dienstkonto.
   - Verworfen: Der Betreiber nimmt lieber eine Admin-Seite in Kauf und will dafür maximale Geschwindigkeit.
2. **Cloudflare Worker + D1** — **gewählt**
   - Am schnellsten, kostenlos ohne Karte, starke Konsistenz.
   - Kosten: Das Sheet fällt weg, deshalb die Admin-Seite.
3. **Supabase**
   - Vorteil: ähnlich schnell, tabellenartige Oberfläche.
   - Verworfen: Gratis-Projekte pausieren nach einer Woche ohne Nutzung, für eine Freundes-App mit Pausen lästig.

Innerhalb von Ansatz 2 entschieden (Entscheidung des Designers, vom Betreiber bestätigt):

- **Bilder in D1** statt KV oder R2 (Gründe siehe oben).
- **Deploy automatisch über GitHub Actions**, nicht manuell vom Mac.
- **Umzug** per einmaligem Export aus dem alten Skript und Import in D1, danach Umschalten der App.
- **Admin-Seite in der App**, gleicher Login, Admin-Markierung am Account, serverseitig bei jeder Admin-Aktion geprüft.

## Admin-Seite

Nur für den Admin-Account sichtbar: ein Eintrag „Verwaltung“ in der App. Der Server prüft bei **jeder** Admin-Aktion die Admin-Markierung des Token-Inhabers. Ohne sie: Fehler `not_allowed`.

Funktionen, also alles, was heute laut README im Sheet gemacht wird:

| Bereich | Aktionen |
|---|---|
| Personen | anlegen (Name + Startpasswort); Passwort zurücksetzen (neues Passwort setzen, meldet alle Geräte der Person ab); überall abmelden (Token löschen) |
| Punkte | Betrag ändern; löschen (inkl. zugehöriger Bilder); Status von Hand setzen: offen / bestätigt / abgelehnt, bei jedem Punkt und in jedem Zustand |
| Beweisbilder | jedes Bild ansehen und löschen, nicht nur eigene |
| Kategorien | umbenennen (gleiche Namensregeln, keine Duplikate); Emoji setzen/ändern/entfernen (gleiche Emoji-Regeln, keine Tiere); löschen (inkl. aller Punkte und Bilder, mit Sicherheitsabfrage) |

Regeln:

- Namen von Personen: gleiche Normalisierung wie heute, also getrimmt und Groß-/Kleinschreibung egal beim Vergleich; keine Duplikate.
- Passwörter werden nie im Klartext gespeichert, auch nicht kurzzeitig. Das heutige Klartext-Feld `password` mit Hash-beim-ersten-Login entfällt.
- Löschen ist endgültig und braucht in der Oberfläche eine Bestätigung.
- Der Admin kann sich nicht selbst die Admin-Markierung entziehen. Es gibt dafür keine Aktion.
- *Entscheidung des Designers:* Status von Hand ist ein Korrekturwerkzeug wie heute das Sheet. Es gelten also weder „nur offene“ noch „kein Beteiligter entscheidet“.
  - Bei bestätigt/abgelehnt: `decided_by` = Admin-Name, `decided_at` = jetzt.
  - Bei „offen“: beide Felder leeren.
  - Normale Nutzer behalten die heutigen Regeln unverändert.

## Umzug

1. **Export:** Das alte Apps Script bekommt eine Editor-Funktion.
   - Sie schreibt alle Blätter (Nutzer mit `salt`/`hash`/`token`, Kategorien, Punkte, Beweise) und alle Bilder (Base64) als Datei(en) in den Drive des Betreibers.
   - Ab diesem Moment schaltet sie das alte Backend auf **nur lesen**: Schreibaktionen antworten mit dem neuen Fehlercode `maintenance`. Die App zeigt dazu: „Gerade wird umgezogen – bitte in ein paar Minuten nochmal.“
   - So geht nichts verloren, was zwischen Export und Umschalten vergeben würde.
   - *Entscheidung des Designers:* Login im Nur-lesen-Modus geht, solange er nichts schreiben muss. Wer schon einen Token hat, ist sofort drin. Muss ein Token erzeugt oder ein Klartext-Passwort gehasht werden, antwortet er `maintenance`.
   - *Entscheidung des Designers:* Der Export muss mit beliebig vielen Bildern klappen, trotz 6-Minuten-Limit von Apps Script. Er läuft in mehreren Durchgängen, jeder setzt dort fort, wo der letzte aufgehört hat, und schreibt eigene Dateien. Erneutes Ausführen nach dem letzten Durchgang meldet „fertig“.
2. **Import:** Der Betreiber lädt die Datei(en) herunter und startet ein Import-Skript (`npm run import -- <Datei>`). Es schickt die Daten in Portionen an den Worker.
   - Der Import-Weg ist nur mit einem Import-Schlüssel (Worker-Secret) nutzbar, und nur bis der Import abgeschlossen ist.
   - *Entscheidung des Designers:* Ein abgebrochener Import ist kein Drama.
     - Jede Portion ist wiederholbar: gleiche IDs überschreiben, nichts doppelt.
     - Das Skript kann einfach neu gestartet werden; „zurücksetzen“ leert die Datenbank, solange der Import nicht abgeschlossen ist.
     - Erst der letzte Schritt „abschließen“ (nach erfolgreicher Zählprüfung) sperrt den Import-Weg endgültig.
     - Vor dem Abschluss antwortet der Worker auf normale Anfragen mit `maintenance`.
   - Der Admin-Account wird beim Import per Nutzername bestimmt.
   - Nutzer, deren Passwort noch im Klartext steht (nie eingeloggt), werden beim Import gehasht.
   - Am Ende prüft das Skript die Anzahl pro Tabelle gegen den Export und meldet Abweichungen.
3. **Umschalten:** `API_URL` auf den Worker, Service-Worker-Cache hochzählen, Push. Danach bleiben Sheet und Drive unangetastet als Sicherung.

Das README beschreibt die Schritte für den Betreiber, inklusive Cloudflare-Account anlegen.

## Einrichtung durch den Betreiber (Entscheidung des Designers)

- Der Betreiber legt einmal im Cloudflare-Dashboard an:
  - den Account,
  - die D1-Datenbank,
  - einen API-Token mit den Rechten „Workers bearbeiten“ und „D1 bearbeiten“,
  - den Import-Schlüssel als Worker-Secret.
- Die Datenbank-ID ist kein Geheimnis und steht in der Worker-Konfiguration im Repo.
- API-Token und Account-ID kommen als GitHub-Secrets dazu. Danach läuft jeder Deploy ohne Handarbeit.
- Das README führt Schritt für Schritt durch.

## Alter Code (Entscheidung des Designers)

- Der Apps-Script-Code (`backend/`) bleibt bis zum Umzug im Repo, weil der Export ihn braucht, und bekommt nur noch Export und Nur-lesen-Modus.
- Die neue Logik darf durchgehend asynchron sein. Es gibt keine Pflicht, synchrone und asynchrone Logik parallel zu pflegen.
- Nach erfolgreichem Umzug wird `backend/` samt Tests in einem Aufräumschritt entfernt; das README verweist auf die Git-Historie.

## Dem Builder überlassen

- Struktur des Worker-Codes. Die bestehende Trennung „Logik ↔ Speicher (`store`) ↔ Umgebung (`deps`)“ darf genutzt oder ersetzt werden. Hinweis: D1 ist asynchron, die heutige Logik synchron.
- Tabellenschema, Indizes, Migrationsdateien.
- Ob die Admin-Funktionen in `app.js` oder einem eigenen Modul leben, und ihre Gestaltung im bestehenden Stil.
- Format und Portionierung von Export und Import.
- Wie der lokale Dev-Server die neue Logik nutzt (eigener In-Memory-Store oder lokales SQLite).
- Die Seed-Daten des Dev-Servers bekommen einen Admin.
