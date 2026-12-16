# Reaktionen an Vergaben Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jede eingeloggte Person kann auf offene und bestätigte Vergaben mit genau einer von 😂 🔥 👎 reagieren; der Verlauf zeigt Zählungen, die eigene Reaktion und auf langes Drücken die Namen.

**Architecture:** Neue D1-Tabelle `reactions` (Schlüssel Vergabe + Person), eine Worker-Aktion `react`, und `getCategory` liefert Reaktionen pro Eintrag mit. In der App berechnet ein kleines, reines Modul `app/reactions.js` Zählung und Umschalten; `app/app.js` zeigt die Reihe und aktualisiert optimistisch.

**Tech Stack:** Cloudflare Worker + D1 (SQL), Vanilla-ES-Module-PWA, `node --test`, lokales D1 über `dev/d1.js` (`node:sqlite`).

**Spec:** `docs/superpowers/specs/2026-12-16-x-punkt-reaktionen-design.md`

## Global Constraints

- Erlaubte Reaktionen, genau diese Reihenfolge: `😂`, `🔥`, `👎`.
- Pro Person und Vergabe höchstens eine Reaktion; gleiches Emoji erneut = entfernen, anderes Emoji = ersetzen.
- Reagieren nur auf Vergaben mit Status offen (`offen`) oder bestätigt (`bestätigt` oder leer); sonst `not_allowed`. Unbekannte Vergabe: `not_found`. Ungültiges Emoji: `invalid_input`.
- Jede eingeloggte Person darf reagieren, auch Beteiligte.
- Admin löscht Vergabe oder Kategorie → deren Reaktionen werden im selben Batch mitgelöscht.
- Antippen eines Eintrags öffnet weiterhin die Beweisbilder; Antippen einer Reaktion darf das nicht.
- Alle Nutzer-Strings in HTML mit `escapeHtml`.
- Booleans nie an D1 binden (0/1 verwenden); `bind(undefined)` ist verboten.
- Service-Worker-Cache-Version: `x-punkt-v14`.
- Commit-Nachrichten auf Deutsch, enden mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Zwei Personen reagieren gleichzeitig** auf dieselbe Vergabe: beide Reaktionen bleiben erhalten (keine überschreibt die andere). Test in Task 1.
2. **Dieselbe Person tippt zweimal schnell** (zwei parallele `react`-Aufrufe mit demselben Emoji): Ergebnis ist genau eine oder keine Reaktion, nie zwei Zeilen für die Person. Test in Task 1 (PRIMARY KEY).
3. **Reaktion auf abgelehnte/zurückgezogene Vergabe** (z. B. aus veraltetem Cache): `not_allowed`, nichts gespeichert. Test in Task 1.
4. **Speichern schlägt fehl** (Netz weg): die Reihe springt auf den vorherigen Stand zurück und `flash` zeigt eine Meldung. Test in Task 2 über die reine Funktion `toggleReaction` + Rollback im Browser-Check.
5. **Benutzername mit HTML-Zeichen** in der Namensliste (langes Drücken): wird escaped. Test in Task 2.

---

### Task 1: Worker – Tabelle, Aktion `react`, Reaktionen in `getCategory`

**Files:**
- Create: `worker/migrations/0002_reactions.sql`
- Modify: `worker/db.js`, `worker/actions.js`, `worker/rules.js` (Konstante)
- Test: `tests/worker/reactions.test.js` (neu)

**Interfaces:**
- Produces (rules.js): `export const REACTIONS = ['😂', '🔥', '👎']`
- Produces (db.js):
  - `reactionsOfCategory(db, categoryId) -> Promise<[{ point_id, username, emoji }]>`
  - `reactionsOfPoint(db, pointId) -> Promise<[{ emoji, username }]>` (sortiert nach `created_at`, dann `username`)
  - `setReaction(db, { point_id, username, emoji, created_at }) -> Promise<void>` (Upsert über `ON CONFLICT(point_id, username) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`)
  - `removeReaction(db, pointId, username) -> Promise<void>`
  - `deletePointWithProofs` und `deleteCategoryCascade` löschen zusätzlich `reactions` im selben Batch (Rückgabewert unverändert: ob Punkt bzw. Kategorie gelöscht wurde — Index im Ergebnis-Array anpassen).
- Produces (Aktion): `react { pointId, emoji }` → `{ ok: true, data: { pointId, reactions: [{ emoji, username }] } }`; `emoji: ''` entfernt die eigene Reaktion. Fehler: `invalid_input`, `not_found`, `not_allowed`, `unauthorized`.
- Produces (`getCategory`): jeder Eintrag in `history` und `open` hat `reactions: [{ emoji, username }]` (leeres Array, wenn keine).

- [ ] **Step 1: Migration anlegen** `worker/migrations/0002_reactions.sql`:
  Tabelle `reactions(point_id TEXT NOT NULL, username TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (point_id, username))` und `CREATE INDEX IF NOT EXISTS idx_reactions_point ON reactions(point_id)`. Prüfen, dass `applyMigrations` in `dev/d1.js` alle Dateien des Ordners in Namensreihenfolge ausführt (sonst dort ergänzen).

- [ ] **Step 2: Failing tests schreiben** in `tests/worker/reactions.test.js` (mit `setupAs` aus `tests/worker/helpers.js`; Nutzer Anna, Ben, Carla; eine Kategorie; Punkte: `p-ok` bestätigt Anna→Ben, `p-open` offen Anna→Ben, `p-rej` abgelehnt, `p-wd` zurückgezogen — Statuswerte so, wie `worker/rules.js` sie verwendet):
  - `react setzt, ersetzt und entfernt die eigene Reaktion`: Ben `😂` → reactions `[{emoji:'😂',username:'Ben'}]`; Ben `🔥` → `[{emoji:'🔥',username:'Ben'}]`; Ben `''` → `[]`.
  - `Beteiligte und Unbeteiligte dürfen reagieren, je eine Zeile`: Anna `😂`, Ben `😂`, Carla `👎` auf `p-ok` → `reactionsOfPoint` hat 3 Einträge.
  - `zwei gleichzeitige Reaktionen verschiedener Personen bleiben beide` (Review Focus 1): `Promise.all([Anna 😂, Ben 🔥])` → beide vorhanden.
  - `doppelter Tipp derselben Person ergibt höchstens eine Zeile` (Review Focus 2): `Promise.all([Ben 😂, Ben 😂])` → `SELECT count(*) FROM reactions WHERE username='Ben'` ≤ 1.
  - `offene Vergabe: erlaubt` → ok auf `p-open`.
  - `abgelehnt/zurückgezogen: not_allowed, nichts gespeichert` (Review Focus 3).
  - `unbekannte Vergabe: not_found`; `Emoji ❤️ oder 'x': invalid_input`; `ohne Token: unauthorized`.
  - `getCategory liefert reactions an history und open`: nach Reaktionen auf `p-ok` und `p-open` haben die Einträge die erwarteten `reactions`; ein Eintrag ohne Reaktionen hat `[]`.
  - `Admin-Löschen nimmt Reaktionen mit`: Anna (Admin) `adminDeletePoint p-ok` → `reactionsOfPoint(p-ok)` leer; `adminDeleteCategory` → keine Reaktionen der Kategorie mehr.
  - `Wartung`: nicht nötig (Gate liegt in `worker/index.js`, gilt für alle Aktionen).

- [ ] **Step 3: Tests laufen lassen, müssen fehlschlagen**
  Run: `node --test tests/worker/reactions.test.js`
  Expected: FAIL (`react` unbekannt / Funktionen fehlen).

- [ ] **Step 4: Implementieren** – `REACTIONS` in `worker/rules.js`; db-Funktionen in `worker/db.js`; Aktion `react` in `worker/actions.js` (in `ACTIONS` mit `needsAuth = true`, Prüfreihenfolge: Emoji gültig (`''` oder in `REACTIONS`) → Punkt existiert → Status offen/bestätigt (`OPEN` oder `isCounted`) → setzen/entfernen → `reactionsOfPoint` zurückgeben); `getCategory` lädt `reactionsOfCategory` parallel zu den anderen Abfragen und hängt `reactions` an jeden Eintrag.

- [ ] **Step 5: Tests laufen lassen**
  Run: `npm test`
  Expected: alle grün (vorher 140 + neue).

- [ ] **Step 6: Commit**
```bash
git add worker/migrations/0002_reactions.sql worker/db.js worker/actions.js worker/rules.js tests/worker/reactions.test.js dev/d1.js
git commit -m "Worker: Reaktionen an Vergaben"
```

---

### Task 2: App – Reaktionsreihe im Verlauf

**Files:**
- Create: `app/reactions.js`
- Modify: `app/app.js`, `app/styles.css`, `app/sw.js`
- Test: `tests/reactions.test.js` (neu), `tests/sw.test.js`

**Interfaces:**
- Consumes: Aktion `react { pointId, emoji }` und `reactions` an Einträgen aus Task 1.
- Produces (`app/reactions.js`):
  - `export const REACTIONS = ['😂', '🔥', '👎']`
  - `summarize(reactions, me) -> [{ emoji, count, mine, names }]` — immer drei Einträge in `REACTIONS`-Reihenfolge; `mine` vergleicht Namen ohne Groß-/Kleinschreibung; `names` in Eingangsreihenfolge.
  - `toggleReaction(reactions, me, emoji) -> { reactions, emoji }` — neues Array (Eingabe unverändert) und das an den Server zu sendende Emoji (`''`, wenn die eigene Reaktion gleich `emoji` war).
  - `reactionRow(pointId, reactions, me) -> string` — HTML: ein Container `<div class="reactions">` mit drei `<button type="button" class="react[ mine][ empty]" data-react="<emoji>" data-point="<id>" aria-pressed="true|false" title="<escaped names>">emoji count?</button>`; Zahl nur bei count > 0; alle Strings escaped.

- [ ] **Step 1: Failing tests** in `tests/reactions.test.js`:
  - `summarize zählt, markiert die eigene und hält die Reihenfolge`: `[{emoji:'🔥',username:'Ben'},{emoji:'😂',username:'anna'},{emoji:'😂',username:'Carla'}]`, me `'Anna'` → `[{emoji:'😂',count:2,mine:true,names:['anna','Carla']},{emoji:'🔥',count:1,mine:false,names:['Ben']},{emoji:'👎',count:0,mine:false,names:[]}]`.
  - `toggleReaction setzt, ersetzt, entfernt` (drei Fälle, inkl. dass die Eingabe nicht verändert wird und `emoji` `''` beim Entfernen ist).
  - `reactionRow escaped Namen und Ids` (Review Focus 5): Name `<b>x</b>` erscheint als `&lt;b&gt;x&lt;/b&gt;` im `title`; `aria-pressed="true"` beim eigenen.
  - in `tests/sw.test.js`: Erwartung auf `x-punkt-v14` und `reactions.js` in der SHELL-Liste.

- [ ] **Step 2: Tests laufen lassen, müssen fehlschlagen**
  Run: `node --test tests/reactions.test.js tests/sw.test.js`
  Expected: FAIL.

- [ ] **Step 3: Implementieren**
  - `app/reactions.js` wie oben (importiert `escapeHtml` aus `./format.js`).
  - `app/app.js`: `reactionRow(...)` in `historyItem` und `openItem` (nur wenn `h.id` vorhanden und nicht `saving`). Klick auf `[data-react]`: `toggleReaction` auf den Eintrag in `shown.data` **und** im Cache `cat:<id>` anwenden, `drawCategory()`, dann `call('react', { pointId, emoji })`; bei Erfolg die `reactions` des Eintrags durch die Serverantwort ersetzen (Cache + `shown`), bei Fehler (außer `unauthorized`) den vorherigen Stand wiederherstellen, `flash = 'Reaktion nicht gespeichert: ' + errText(err)` und neu zeichnen. Der bestehende Eintrags-Klick ignoriert Klicks auf Buttons bereits (`e.target.closest('button')`) — beibehalten.
  - Langes Drücken (~500 ms, `pointerdown`/`pointerup`/`pointerleave`) auf eine Reaktion zeigt die Namen kurz in `#flash` (z. B. „😂 Ben, Anna“) statt umzuschalten; ein normaler Tipp schaltet um. `title` bleibt als Desktop-Fallback.
  - `app/styles.css`: kleine Pill-Buttons in einer Reihe unter dem Eintrag; `.mine` hervorgehoben, `.empty` blass; im vorhandenen Stil.
  - `app/sw.js`: `CACHE = 'x-punkt-v14'`, `./reactions.js` in SHELL.

- [ ] **Step 4: Tests laufen lassen**
  Run: `npm test`
  Expected: alle grün.

- [ ] **Step 5: Browser-Check** (Controller, `npm run dev`, 375×812): als Anna Kategorie + bestätigte und offene Vergabe anlegen (als Ben bestätigen lassen); 😂 tippen → sofort „😂 1“ hervorgehoben; 🔥 tippen → ersetzt; 🔥 erneut → leer; Eintrag (nicht Reaktion) antippen → Beweisbilder öffnen sich; als Ben auf dieselbe Vergabe 😂 → Anna sieht nach Neuladen „😂 1“ (nicht hervorgehoben); langes Drücken zeigt Namen; Netz im DevTools/Server stoppen → Tipp springt zurück, Meldung erscheint (Review Focus 4).

- [ ] **Step 6: Commit**
```bash
git add app/reactions.js app/app.js app/styles.css app/sw.js tests/reactions.test.js tests/sw.test.js
git commit -m "App: Reaktionen im Verlauf"
```
