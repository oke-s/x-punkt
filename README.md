# X-Punkt

Ranglisten für dich und deine Freunde. Jeder kann Kategorien anlegen (z. B. „Bier“) und anderen **Bier-Punkte** geben, positiv oder negativ. Eine Vergabe zählt erst, wenn sie jemand Unbeteiligtes bestätigt hat. Pro Kategorie gibt es eine Rangliste und einen Verlauf.

- **Frontend:** statische Web-App (PWA) in `app/`, kostenlos auf GitHub Pages
- **Backend:** ein Cloudflare Worker mit einer D1-Datenbank (`worker/`), der Login und Schreibzugriffe prüft. Er läuft im kostenlosen Cloudflare-Tarif. Das alte Backend (Google Sheet + Apps Script, `backend/`) gilt nur noch bis zum Umzug, siehe unten.

## Einrichtung Cloudflare (einmalig)

1. Lege einen kostenlosen Account bei [Cloudflare](https://dash.cloudflare.com) an.
2. Lege eine D1-Datenbank namens `x-punkt` an (Dashboard: **Storage & Databases → D1 → Create**). Kopiere ihre **Datenbank-ID** und trage sie in `wrangler.toml` bei `database_id` ein (statt `HIER-EINTRAGEN`).
3. Erstelle einen **API-Token** (Dashboard: **My Profile → API Tokens**) mit den Rechten **Workers Scripts: Edit** und **D1: Edit**. Notiere außerdem die **Account-ID**.
4. Lege im GitHub-Repo unter **Settings → Secrets and variables → Actions** zwei Secrets an:
   - `CLOUDFLARE_API_TOKEN` ← der API-Token
   - `CLOUDFLARE_ACCOUNT_ID` ← die Account-ID
5. Pushe auf `main`. Der Workflow „Worker deployen“ (`.github/workflows/worker.yml`) führt die Tests aus, wendet die D1-Migrationen an und deployt den Worker. Solange in `wrangler.toml` noch `HIER-EINTRAGEN` steht, wird das Deployen übersprungen. Danach steht der Worker unter einer URL wie `https://x-punkt.<dein-subdomain>.workers.dev`.
6. Melde dich einmalig bei Cloudflare an (im Repo-Ordner): `npx wrangler login`. Setze dann den **Import-Schlüssel** als Worker-Secret (denke dir ein langes Zufallspasswort aus, er wird nur für den Umzug gebraucht):

   ```bash
   npx wrangler secret put IMPORT_KEY
   ```

   Wrangler fragt den Wert ab. Er steht nirgends im Repo.

Solange der Import nicht abgeschlossen ist, antwortet der Worker auf jede Aktion außer dem Import mit der Wartungsmeldung „Gerade wird umgezogen – bitte in ein paar Minuten nochmal.“

## Umzug vom alten Backend

Alle Daten (Nutzer, Kategorien, Punkte, Beweisbilder) werden verlustfrei übernommen. Angemeldete Geräte bleiben angemeldet, und Passwörter gelten weiter. Plane etwas Zeit ein, denn die alte App ist ab dem ersten Exportlauf nur noch lesbar.

1. **Altes Apps Script aktualisieren:** Im Apps-Script-Editor `logic.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern. Dann **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.**
2. **Export ausführen:** Im Editor die Funktion **`exportAll`** auswählen und **Ausführen**. Das Skript schafft pro Lauf nur einen Teil, deshalb so oft wiederholen, bis im Ausführungsprotokoll **„fertig“** steht (oder „fertig (N Bild(er) fehlen in Drive)“, wenn einzelne Bilder in Drive nicht mehr existieren).
   - Der erste Lauf schaltet die alte App auf **nur lesen** (mit Wartungsmeldung), damit sich während des Exports nichts mehr ändert.
   - Meldet ein Lauf „Export bleibt hängen bei …“, ist ein Bild nicht lesbar. Einfach erneut ausführen. Nach 3 Fehlversuchen pro Bild zählt es als fehlend.
   - Ergebnis ist der Drive-Ordner **„X-Punkt Export“** mit `daten.json` und `bilder-<n>.json`.
3. **Ordner herunterladen** und entpacken.
4. **Importieren** (Node ≥ 23.4):

   ```bash
   npm run import -- <Ordner> --url <Worker-URL> --admin <Name>
   ```

   - `<Ordner>`: der entpackte Export; `<Worker-URL>`: die URL des Workers; `<Name>`: der Nutzername, der Admin werden soll (muss im Export vorkommen).
   - Das Skript fragt den **Import-Schlüssel** ab (die Eingabe bleibt unsichtbar), überträgt alles in Blöcken und vergleicht danach die Anzahl der Zeilen pro Tabelle mit dem Export.
   - Beweise, deren Bild im Export fehlt (Meldung „fehlen in Drive“), werden mit einer Warnung übersprungen; die Zählprüfung erwartet dann entsprechend weniger Beweise, der Rest wird normal importiert.
   - **Größe:** Eine D1-Datenbank im kostenlosen Tarif fasst höchstens **500 MB** (die 5 GB gelten pro Konto, nicht pro Datenbank). Das Skript summiert vor dem Hochladen die Größe des Exports: Ab etwa 300 MB warnt es, ab etwa 450 MB bricht es ohne Upload ab. Die Größe siehst du vorab an der Ordnergröße des entpackten Exports (z. B. `du -sh <Ordner>`).
   - Stimmen die Zahlen, fragt es **„Abschließen? (j/n)“**. Mit `j` wird der Import beendet, der Worker nimmt Anfragen an und der Import-Weg ist gesperrt. Mit `n` kannst du später erneut importieren.
   - Ein abgebrochener Import lässt sich mit `--reset` neu starten: Das leert die Datenbank vorher (nur vor dem Abschließen möglich).
5. **App umstellen:** Trage die Worker-URL in `app/config.js` bei `API_URL` ein und pushe auf `main`. Danach läuft die App auf dem neuen Backend.
6. **Export löschen:** Nach erfolgreichem Import den lokalen Export-Ordner und den Drive-Ordner „X-Punkt Export“ (samt Papierkorb) löschen. `daten.json` enthält Passwort-Hashes, Tokens und eventuell Klartext-Passwörter.

Hinweis: Stellst du die Datenbank per D1 Time Travel auf einen Zeitpunkt vor dem Ende des Imports zurück, wird auch `import_done` zurückgesetzt, und der Worker meldet wieder Wartung, bis der Import erneut abgeschlossen wird.

**Abbruch:** Wenn der Umzug nach dem Start des Exports abgebrochen werden muss, bleibt die alte App schreibgeschützt, bis du im Apps-Script-Editor unter **Projekteinstellungen → Skripteigenschaften** die Eigenschaft `READ_ONLY` löschst. Soll der Umzug später neu beginnen, führe einfach `exportAll` erneut aus: War die App zwischenzeitlich beschreibbar, beginnt der Export von vorn (neuer Schnappschuss, der alte Inhalt des Ordners „X-Punkt Export“ landet im Drive-Papierkorb).

Das alte `backend/` wird erst nach einem erfolgreichen Umzug entfernt.

## App veröffentlichen

1. Lege ein GitHub-Repository an und pushe dieses Projekt auf `main`. (Pages ist im kostenlosen Plan nur für öffentliche Repos verfügbar. Das ist unkritisch, denn das Repo enthält keine Passwörter oder Schlüssel. Die Worker-URL allein nützt niemandem ohne Login.)
2. Wähle im Repo unter **Settings → Pages → Source** die Option **GitHub Actions**.
3. Nach dem nächsten Push steht die App unter `https://<dein-name>.github.io/<repo>/`.

## Aufs Handy

Öffne die Seite und wähle **Teilen → Zum Home-Bildschirm** (iPhone) bzw. **⋮ → App installieren** (Android).

## Verwaltung

Die Sheet-Tabelle ist ersetzt durch die **Admin-Seite** in der App (Route `#/admin`). Admins sehen oben in der Leiste den Link **„Verwaltung“**, andere Nutzer nicht. Dort kannst du:

| Was | So geht's |
|---|---|
| Person anlegen | **Person anlegen** mit Name und Startpasswort |
| Passwort zurücksetzen | Bei der Person **Passwort setzen** (meldet die Person auch überall ab) |
| Person überall abmelden | Bei der Person **Überall abmelden** |
| Vergabe korrigieren, entscheiden oder löschen | Bei der Kategorie **Punkte** |
| Beweisbild entfernen | Bei der Kategorie **Punkte**, dann **Bilder** an der Vergabe |
| Kategorie umbenennen, Emoji ändern, löschen | Bei der Kategorie **Umbenennen**, **Emoji**, **Löschen** |

Jede Admin-Aktion prüft auf dem Server, ob du Admin bist; sonst kommt `not_allowed`. Änderungen wirken sofort, ein neues Deployen ist nicht nötig.

## Sicherung

Die D1-Datenbank hat **Time Travel**: Du kannst sie auf jeden Zeitpunkt der letzten **7 Tage** (Gratis-Tarif) zurücksetzen, z. B. mit `npx wrangler d1 time-travel restore x-punkt --timestamp=<Zeitpunkt>`. Mit `npx wrangler d1 time-travel info x-punkt` siehst du den aktuellen Stand.

## Entwicklung

Benötigt Node 23.4+ (wegen `node:sqlite`, sonst keine weiteren Abhängigkeiten, kein Cloudflare-Account nötig).

```bash
npm test      # alle Tests
npm run dev   # lokaler Server auf http://localhost:8787
```

Der Dev-Server nutzt dieselben Worker-Module und dasselbe SQL wie die Produktion, aber mit einer In-Memory-Datenbank (`node:sqlite`), die beim Neustart verloren geht. Testnutzer sind **Anna** (Admin), **Ben** und **Carla**, jeweils mit dem Passwort „test“. Der Import gilt im Dev als abgeschlossen.

## Regeln

- Punkte: ganze Zahl ungleich 0, höchstens ±1000 pro Vergabe; Grund optional, bis 140 Zeichen
- Keine Punkte an sich selbst
- Jede Vergabe ist zuerst **offen** und zählt erst, wenn jemand bestätigt, der weder vergeben noch bekommen hat; die erste Entscheidung (bestätigen oder ablehnen) gilt
- Wer vergeben hat, kann eine offene Vergabe zurückziehen
- Vergaben von vor der Bestätigungspflicht (leerer `status`) gelten als bestätigt
- Beweisbilder sind optional: jeder darf zu offenen oder bestätigten Vergaben Bilder hinzufügen, höchstens 5 pro Vergabe; löschen kann man nur eigene Bilder. Die Bilder sind privat und nur in der App sichtbar
- Kategorienamen: 1–40 Zeichen; Groß-/Kleinschreibung zählt bei Duplikaten nicht; aus „Bier-Punkt“ wird „Bier“
- Nutzernamen beim Login: Groß-/Kleinschreibung egal

## Altes Backend (bis zum Umzug)

Dieser Teil betrifft nur das alte Google-Sheet-Backend (`backend/`). Nach dem Umzug brauchst du ihn nicht mehr.

### Einrichtung Sheet + Skript (alt)

1. Lege in Google Drive ein neues Google Sheet an, z. B. „X-Punkt“.
2. Öffne im Sheet **Erweiterungen → Apps Script**.
3. Lege dort drei Skriptdateien an (**+ → Skript**) und kopiere jeweils den ganzen Inhalt hinein:
   - `logic` ← `backend/logic.js`
   - `sheetStore` ← `backend/sheetStore.js`
   - `Code` ← `backend/Code.js` (die vorhandene `Code.gs` ersetzen)
4. Speichern. Wähle oben die Funktion **`setupSheets`** und klicke **Ausführen**. Erteile beim ersten Mal die Berechtigung („Erweitert → zu X-Punkt wechseln“, denn das Skript ist dein eigenes).
   Danach hat das Sheet die Blätter **Nutzer**, **Kategorien** und **Punkte**.
5. Trage im Blatt **Nutzer** pro Person den `username` und ein Startpasswort in `password` ein. Die anderen Spalten bleiben leer.
   Beim ersten Login wird das Passwort automatisch durch einen Hash ersetzt. (Im Versionsverlauf des Sheets bleibt das Startpasswort sichtbar, deshalb einfache Startpasswörter vergeben, die niemand woanders nutzt.)
6. Klicke auf **Bereitstellen → Neue Bereitstellung**, Typ **Web-App**:
   - *Ausführen als:* **Ich**
   - *Zugriff:* **Jeder**

   Kopiere danach die **Web-App-URL** (endet auf `/exec`).

### Verwaltung im Sheet

| Was | So geht's |
|---|---|
| Person hinzufügen | Neue Zeile in **Nutzer** mit `username` + `password` |
| Passwort zurücksetzen | In der Zeile `salt`, `hash` **und** `token` leeren, neues `password` eintragen (das Leeren von `token` meldet alte Geräte ab) |
| Person umbenennen | Besser nicht: Punkte hängen am Namen. Falls doch, den Namen auch in **Punkte** (`from_user`/`to_user`) ersetzen |
| Person überall abmelden | Zelle `token` leeren |
| Punkte korrigieren | Zeile in **Punkte** löschen oder `amount` ändern |
| Vergabe von Hand bestätigen/verwerfen | In **Punkte** die Spalte `status` auf `bestätigt` bzw. `abgelehnt` setzen (leer = bestätigt, `offen` = wartet) |
| Beweisbild entfernen | Zeile in **Beweise** löschen und die Datei (Name `<Punkt-ID>_<Beweis-ID>.jpg`) im Drive-Ordner **X-Punkt Beweise** in den Papierkorb legen |
| Emoji einer Kategorie setzen/ändern | Spalte `emoji` in **Kategorien** (genau ein Emoji, leer = Anfangsbuchstabe) |
| Kategorie umbenennen/löschen | Zeile in **Kategorien** ändern bzw. löschen (Punkte der Kategorie dann ebenfalls löschen) |

**Wichtig:** Nach Änderungen am *Skript* musst du unter **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version** neu bereitstellen, sonst läuft die alte Version weiter. Änderungen an den *Daten* im Sheet wirken sofort.

### Update: Bestätigungspflicht (bestehende Installation)

Bisher vergebene Punkte bleiben unverändert und zählen weiter. Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie hängt im Blatt **Punkte** die Spalten `status`, `decided_by` und `decided_at` an, ohne vorhandene Zeilen zu ändern.
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 3 erledigt ist, meldet die neue App beim Bestätigen einen Fehler, weil das alte Skript die Aktion nicht kennt.

### Update: Beweisbilder (bestehende Installation)

Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie legt das Blatt **Beweise** und in deinem Google Drive den privaten Ordner **X-Punkt Beweise** an. Google fragt dabei einmal nach der Berechtigung für Drive – erlauben. (Der Dialog nennt Zugriff auf dein Drive; das Skript nutzt nur diesen Ordner.)
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 3 erledigt ist, meldet die App beim Hochladen eines Bildes einen Fehler; Punkte vergeben geht trotzdem.

### Update: Emoji für Kategorien (bestehende Installation)

Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie hängt im Blatt **Kategorien** die Spalte `emoji` an; bestehende Kategorien behalten ihren Anfangsbuchstaben.
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 2 erledigt ist, laden die Kategorien nicht; bis Schritt 3 wird ein gewähltes Emoji nicht gespeichert.

