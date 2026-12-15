# X-Punkt

Ranglisten für dich und deine Freunde. Jeder kann Kategorien anlegen (z. B. „Bier“) und anderen **Bier-Punkte** geben, positiv oder negativ. Eine Vergabe zählt erst, wenn sie jemand Unbeteiligtes bestätigt hat. Pro Kategorie gibt es eine Rangliste und einen Verlauf.

- **Frontend:** statische Web-App (PWA) in `app/`, kostenlos auf GitHub Pages
- **Backend:** ein Google Sheet von dir plus ein kleines Apps Script (`backend/`), das Login und Schreibzugriffe prüft. Das Sheet selbst bleibt privat.

## Einrichtung (einmalig, ca. 15 Minuten)

### 1. Google Sheet + Skript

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

### 2. App veröffentlichen

1. Trage die URL in `app/config.js` bei `API_URL` ein.
2. Lege ein GitHub-Repository an und pushe dieses Projekt auf `main`. (Pages ist im kostenlosen Plan nur für öffentliche Repos verfügbar. Das ist unkritisch, denn das Repo enthält keine Passwörter. Die Skript-URL allein nützt niemandem ohne Login.)
3. Wähle im Repo unter **Settings → Pages → Source** die Option **GitHub Actions**.
4. Nach dem nächsten Push steht die App unter `https://<dein-name>.github.io/<repo>/`.

### 3. Aufs Handy

Öffne die Seite und wähle **Teilen → Zum Home-Bildschirm** (iPhone) bzw. **⋮ → App installieren** (Android).

## Verwaltung im Sheet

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

## Update: Bestätigungspflicht (bestehende Installation)

Bisher vergebene Punkte bleiben unverändert und zählen weiter. Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie hängt im Blatt **Punkte** die Spalten `status`, `decided_by` und `decided_at` an, ohne vorhandene Zeilen zu ändern.
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 3 erledigt ist, meldet die neue App beim Bestätigen einen Fehler, weil das alte Skript die Aktion nicht kennt.

## Update: Beweisbilder (bestehende Installation)

Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie legt das Blatt **Beweise** und in deinem Google Drive den privaten Ordner **X-Punkt Beweise** an. Google fragt dabei einmal nach der Berechtigung für Drive – erlauben. (Der Dialog nennt Zugriff auf dein Drive; das Skript nutzt nur diesen Ordner.)
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 3 erledigt ist, meldet die App beim Hochladen eines Bildes einen Fehler; Punkte vergeben geht trotzdem.

## Update: Emoji für Kategorien (bestehende Installation)

Einmalig:

1. Im Apps-Script-Editor die Dateien `logic.js`, `sheetStore.js` und `Code.js` durch die neuen Versionen aus `backend/` ersetzen und speichern.
2. Oben die Funktion **setupSheets** auswählen und **Ausführen**. Sie hängt im Blatt **Kategorien** die Spalte `emoji` an; bestehende Kategorien behalten ihren Anfangsbuchstaben.
3. **Bereitstellen → Bereitstellungen verwalten → Bearbeiten → Version: Neue Version → Bereitstellen.** Die URL bleibt gleich.

Bis Schritt 2 erledigt ist, laden die Kategorien nicht; bis Schritt 3 wird ein gewähltes Emoji nicht gespeichert.

## Entwicklung

Benötigt Node 18+ (keine weiteren Abhängigkeiten).

```bash
npm test      # alle Tests
npm run dev   # lokaler Server auf http://localhost:8787 mit Testnutzern Anna/Ben/Carla (Passwort "test")
```

Der Dev-Server nutzt dieselbe Logik wie das Apps Script, aber mit In-Memory-Daten, die beim Neustart verloren gehen.

## Regeln

- Punkte: ganze Zahl ungleich 0, höchstens ±1000 pro Vergabe; Grund optional, bis 140 Zeichen
- Keine Punkte an sich selbst
- Jede Vergabe ist zuerst **offen** und zählt erst, wenn jemand bestätigt, der weder vergeben noch bekommen hat; die erste Entscheidung (bestätigen oder ablehnen) gilt
- Wer vergeben hat, kann eine offene Vergabe zurückziehen
- Vergaben von vor der Bestätigungspflicht (leerer `status`) gelten als bestätigt
- Beweisbilder sind optional: jeder darf zu offenen oder bestätigten Vergaben Bilder hinzufügen, höchstens 5 pro Vergabe; löschen kann man nur eigene Bilder (die Datei landet im Drive-Papierkorb, 30 Tage wiederherstellbar). Die Bilder sind privat und nur in der App sichtbar
- Kategorienamen: 1–40 Zeichen; Groß-/Kleinschreibung zählt bei Duplikaten nicht; aus „Bier-Punkt“ wird „Bier“
- Nutzernamen beim Login: Groß-/Kleinschreibung egal
