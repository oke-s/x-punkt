# X-Punkt

Ranglisten für dich und deine Freunde. Jeder kann Kategorien anlegen (z. B. „Bier“) und anderen **Bier-Punkte** geben, positiv oder negativ. Eine Vergabe zählt erst, wenn sie jemand Unbeteiligtes bestätigt hat. Pro Kategorie gibt es eine Rangliste und einen Verlauf.

- **Frontend:** statische Web-App (PWA) in `app/`, kostenlos auf GitHub Pages
- **Backend:** ein Cloudflare Worker mit einer D1-Datenbank (`worker/`), der Login und Schreibzugriffe prüft. Er läuft im kostenlosen Cloudflare-Tarif.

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

Der Umzug vom alten Backend (Google Apps Script + Sheet) ist am 16.12.2026 abgeschlossen; der alte Code ist entfernt (in der Git-Historie noch vorhanden). Der Import-Weg des Workers ist seitdem gesperrt. `scripts/import.js` bleibt nur für den Notfall: Wird die Datenbank per D1 Time Travel auf einen Zeitpunkt vor dem Import-Ende zurückgesetzt, meldet der Worker wieder Wartung, bis erneut importiert und abgeschlossen wird (`npm run import -- <Ordner> --url <Worker-URL> --admin <Name> [--reset]`).

## App veröffentlichen

1. Lege ein GitHub-Repository an und pushe dieses Projekt auf `main`. (Pages ist im kostenlosen Plan nur für öffentliche Repos verfügbar. Das ist unkritisch, denn das Repo enthält keine Passwörter oder Schlüssel. Die Worker-URL allein nützt niemandem ohne Login.)
2. Wähle im Repo unter **Settings → Pages → Source** die Option **GitHub Actions**.
3. Nach dem nächsten Push steht die App unter `https://<dein-name>.github.io/<repo>/`.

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
