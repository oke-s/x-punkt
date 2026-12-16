# X-Punkt

Ranglisten für dich und deine Freunde. Jeder kann Kategorien anlegen (z. B. „Bier“) und anderen **Bier-Punkte** geben, positiv oder negativ. Eine Vergabe zählt erst, wenn sie jemand Unbeteiligtes bestätigt hat. Pro Kategorie gibt es eine Rangliste und einen Verlauf.

- **Frontend:** statische Web-App (PWA) in `app/`, kostenlos auf GitHub Pages
- **Backend:** ein Cloudflare Worker mit einer D1-Datenbank (`worker/`), der Login und Schreibzugriffe prüft. Er läuft im kostenlosen Cloudflare-Tarif.

## Cloudflare

Der Worker heißt `x-punkt` und läuft unter **https://x-punkt.x-punkt.workers.dev**; die App spricht ihn über `app/config.js` an. Die D1-Datenbank heißt ebenfalls `x-punkt` (ID in `wrangler.toml`).

- **Deployen:** Jeder Push auf `main`, der `worker/`, `wrangler.toml` oder den Workflow ändert, startet „Worker deployen“ (`.github/workflows/worker.yml`): Tests, D1-Migrationen, Deploy. Von Hand geht es mit `npx wrangler deploy` (vorher einmalig `npx wrangler login`).
- **Secrets im GitHub-Repo** (Settings → Secrets and variables → Actions):
  - `CLOUDFLARE_API_TOKEN`: API-Token mit **Workers Scripts: Edit**, **D1: Edit** und **Account Settings: Read**
  - `CLOUDFLARE_ACCOUNT_ID`: die Account-ID
- **Schema ändern:** neue Datei `worker/migrations/000N_….sql` anlegen und pushen; der Workflow wendet sie an.

## Umzug vom alten Backend

Der Umzug vom alten Backend (Google Apps Script + Sheet) ist am 16.12.2026 abgeschlossen; der alte Code ist entfernt (in der Git-Historie noch vorhanden). Der Import-Weg des Workers ist seitdem gesperrt. `scripts/import.js` bleibt nur für den Notfall: Wird die Datenbank per D1 Time Travel auf einen Zeitpunkt vor dem Import-Ende zurückgesetzt, meldet der Worker Wartung („Gerade wird umgezogen …“), bis erneut importiert und abgeschlossen wird (`npm run import -- <Ordner> --url https://x-punkt.x-punkt.workers.dev --admin <Name> [--reset]`, braucht das Worker-Secret `IMPORT_KEY`).

## App veröffentlichen

Die App läuft unter **https://oke-s.github.io/x-punkt/**. Jeder Push auf `main` veröffentlicht `app/` über GitHub Pages (Workflow `pages.yml`). Nach Änderungen an App-Dateien die Cache-Version in `app/sw.js` (`x-punkt-vN`) erhöhen, damit installierte Apps die neue Version laden.

## Aufs Handy

Öffne die Seite und wähle **Teilen → Zum Home-Bildschirm** (iPhone) bzw. **⋮ → App installieren** (Android).

## Verwaltung

Verwaltet wird über die **Admin-Seite** in der App (Route `#/admin`). Admins sehen oben in der Leiste den Link **„Verwaltung“**, andere Nutzer nicht. Dort kannst du:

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
