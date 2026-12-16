# Mitglieder pro Kategorie Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jede Kategorie bekommt eine eigene Mitgliederliste; nur Mitglieder vergeben, bekommen und bestätigen Punkte, alle sehen alles.

**Architecture:** Neue D1-Tabelle `members` (Migration füllt bestehende Kategorien mit allen Nutzern). Der Worker prüft Mitgliedschaft in `addPoints`, `decidePoint` und der neuen Aktion `addMembers`; `getCategory` liefert Mitglieder und rechnet die Rangliste nur über sie. Die App zeigt Empfänger, Buttons und Hinweise passend; die Verwaltung bekommt ein Mitglieder-Sheet.

**Tech Stack:** Cloudflare Worker + D1 (ESM, `worker/`), Vanilla-ES-Module-PWA (`app/`), Tests mit `node:test` (`npm test`), lokale D1 über `dev/d1.js` (`node:sqlite`).

**Spec:** `docs/superpowers/specs/2026-12-16-x-punkt-mitglieder-design.md`

## Global Constraints

- Neuer Fehlercode: `not_member`; App-Text: `'Du bist (oder die Person ist) kein Mitglied dieser Kategorie.'`
- Namen vergleichen immer über `nameKey` (Groß-/Kleinschreibung egal); gespeichert wird die Schreibweise aus `users`.
- Reaktionen, Beweisbilder ansehen, Kategorien sehen: weiterhin für alle eingeloggten Nutzer.
- Zurückziehen eigener offener Vergaben bleibt ohne Mitgliedsprüfung.
- Sofort-Bestätigung: Gibt es beim Vergeben kein Mitglied außer Geber und Empfänger, wird der Punkt mit `status = 'bestätigt'`, `decided_by = ''`, `decided_at = now` gespeichert.
- SW-Cache: `x-punkt-v16`.
- D1-Regeln: keine Booleans binden, nie `bind(undefined)`; `batch` ist atomar.
- Commit-Nachrichten deutsch, enden mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Mitglied wird entfernt, hat aber Punkte: verschwindet aus der Rangliste, seine Vergaben bleiben im Verlauf und in „offen“ unverändert.
2. Namen in anderer Schreibweise (`'ben'` statt `'Ben'`) beim Vergeben/Hinzufügen: werden als dieselbe Person erkannt, kein doppelter Eintrag.
3. Alte App (v15) vergibt an ein Nicht-Mitglied: Server lehnt mit `not_member` ab, App zeigt einen verständlichen Text statt „Unbekannter Fehler“.
4. Kategorie mit genau zwei Mitgliedern: Punkt zählt sofort, steht im Verlauf statt unter „Wartet auf Bestätigung“, auch direkt nach dem Speichern in der App.
5. Zwei Leute fügen gleichzeitig dieselbe Person hinzu: genau eine Mitgliedszeile, keiner bekommt einen Fehler.

---

### Task 1: Worker — Mitgliedertabelle und Regeln

**Files:**
- Create: `worker/migrations/0003_members.sql`
- Modify: `worker/db.js`, `worker/actions.js`, `worker/admin.js`, `tests/worker/helpers.js`
- Test: `tests/worker/members.test.js` (neu); bestehende Worker-Tests bei Bedarf anpassen

**Interfaces:**
- Produces (API, von Task 2 und 3 genutzt):
  - `createCategory({ name, emoji, members?: string[] })` → `{ ...category, label, members: string[] }`; Ersteller ist immer Mitglied; unbekannter Name in `members` → `invalid_input`, dann wird nichts angelegt.
  - `getCategory` → zusätzlich `members: string[]` (sortiert wie die Rangliste vor Punkten: nach Name, `de`), `isMember: boolean`, `needsApproval: boolean` (= `members.length >= 3`); `ranking` nur über Mitglieder; `open[].canDecide` zusätzlich nur, wenn `isMember`.
  - `addMembers({ categoryId, usernames: string[] })` (nur Mitglieder) → `{ members: string[] }`; idempotent; Fehler `not_found`, `not_member`, `invalid_input` (kein Array, leer, unbekannter Name).
  - `addPoints` → `not_member`, wenn Geber oder Empfänger kein Mitglied; Antwort enthält `status` (`'offen'` oder `'bestätigt'`).
  - `decidePoint` → `not_member`, wenn Entscheider kein Mitglied der Kategorie des Punkts.
  - `listCategories` → `openForMe` zählt nur Kategorien, in denen man Mitglied ist.
  - `adminOverview` → `categories[].members: string[]`.
  - `adminAddMembers({ categoryId, usernames })`, `adminRemoveMember({ categoryId, username })` → `{ members: string[] }`; `not_found` für unbekannte Kategorie bzw. Nicht-Mitglied beim Entfernen.
- Produces (db.js): `membersOf(db, categoryId) → Promise<string[]>`, `addMembers(db, categoryId, usernames, addedBy, at) → Promise<void>`, `removeMember(db, categoryId, username) → Promise<boolean>`, `memberCategoryIds(db, username) → Promise<Set<string>>`.
- Produces (Test-Helfer): `setupWorker({ ..., members })` — ohne `members` werden alle `users` Mitglied aller `categories` (wie die Migration); `members: { [categoryId]: string[] }` legt für die genannten Kategorien genau diese Mitglieder fest.

- [ ] **Step 1: Failing tests schreiben** in `tests/worker/members.test.js` (Setup: Anna, Ben, Carla, Dora; Kategorie `c1` mit `members: { c1: ['Anna','Ben','Carla'] }`):
  - `migration seeds all users into existing categories` — `createD1()`, `0001` und `0002` per `db.exec` einspielen, 2 Nutzer + 2 Kategorien einfügen, `0003` einspielen → 4 Zeilen in `members`.
  - `non-member cannot give points` — Dora → Anna: `{ ok:false, error:'not_member' }`.
  - `cannot give points to a non-member` — Anna → Dora: `not_member`.
  - `recipient name is matched case-insensitively` — Anna → `'ben'`: `ok`, `to_user === 'Ben'`.
  - `non-member cannot decide` — Anna → Ben offen; Dora `decidePoint` → `not_member`; Carla → `ok`.
  - `two members: point counts immediately` — Kategorie `c2` mit `['Anna','Ben']`; Anna → Ben: `status === 'bestätigt'`; `getCategory(c2)`: `open` leer, `history[0].approved_by === ''`, Ben hat die Punkte; `needsApproval === false`.
  - `ranking lists only members` — `getCategory(c1).ranking` enthält Anna, Ben, Carla, nicht Dora; `members` = `['Anna','Ben','Carla']`; für Dora `isMember === false` und alle `open[].canDecide === false`.
  - `removed member keeps history but leaves ranking` — Anna → Ben bestätigt durch Carla; Admin `adminRemoveMember(c1,'Ben')`; Ranking ohne Ben, `history` enthält die Vergabe unverändert.
  - `addMembers: members only, idempotent, parallel-safe` — Dora `addMembers` → `not_member`; Anna fügt `['dora']` hinzu → `members` enthält `'Dora'`; zwei parallele `addMembers(['Dora'])` → beide `ok`, `membersOf` enthält Dora genau einmal; unbekannter Name → `invalid_input`.
  - `createCategory with members` — Anna erstellt mit `['Ben']` → `members` = `['Anna','Ben']`; mit `['Niemand']` → `invalid_input` und `listCategories` unverändert.
  - `openForMe only counts member categories` — offener Punkt in `c1`; Dora sieht `openForMe === 0` für `c1`.
  - `admin delete category removes members` — `adminDeleteCategory(c1)` → keine Zeile mit `category_id = 'c1'` in `members`.

- [ ] **Step 2: Tests laufen lassen**
  Run: `node --test tests/worker/members.test.js`
  Expected: FAIL (u. a. fehlende Tabelle `members` / `not_member` nicht geliefert).

- [ ] **Step 3: Migration `0003_members.sql`** — Tabelle `members(category_id TEXT NOT NULL, username TEXT NOT NULL, added_by TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (category_id, username))`, danach `INSERT OR IGNORE INTO members (category_id, username) SELECT c.id, u.username FROM categories c CROSS JOIN users u;`

- [ ] **Step 4: db.js** — die vier Funktionen aus *Produces*; `addMembers` als ein `batch` aus `INSERT … ON CONFLICT(category_id, username) DO NOTHING`; `deleteCategoryCascade` löscht zusätzlich `members` (Rückgabe-Index anpassen); `openCountsFor` bleibt, das Filtern nach Mitgliedschaft passiert in `listCategories`.

- [ ] **Step 5: Test-Helfer** — `setupWorker` legt nach Nutzern/Kategorien Mitglieder an wie in *Produces* beschrieben.

- [ ] **Step 6: actions.js / admin.js** — Regeln aus *Produces* umsetzen. Namen in `usernames`/`members`/`to` über `userByName` auflösen (gespeicherte Schreibweise). Mitgliedsprüfung mit `nameKey`. Sofort-Bestätigung nach Global Constraints. `addMembers` in die Aktionstabelle (`[addMembers, true]`), Admin-Aktionen in `ADMIN_ACTIONS`.

- [ ] **Step 7: Ganze Suite**
  Run: `npm test`
  Expected: alle grün. Bestehende Tests, die jetzt an Mitgliedschaft scheitern, mit passendem `members`-Setup anpassen statt Regeln aufzuweichen; jede Anpassung als `Ruling:` im Ledger.

- [ ] **Step 8: Commit**
```bash
git add worker tests/worker
git commit -m "Worker: Mitglieder pro Kategorie"
```

### Task 2: App — Mitglieder auf Kategorie- und Erstellen-Seite

**Files:**
- Modify: `app/app.js`, `app/format.js`, `app/optimistic.js`, `app/sw.js`, `app/styles.css` (nur falls nötig)
- Test: `tests/optimistic.test.js`, `tests/format.test.js`, `tests/sw.test.js`

**Interfaces:**
- Consumes: Task-1-API (`createCategory.members`, `getCategory.members/isMember/needsApproval`, `addMembers`, `addPoints.status`, Fehler `not_member`).
- Produces: `savedPointEffect(point) → 'open' | 'counted'` in `app/optimistic.js` (`'counted'`, wenn `point.status === 'bestätigt'`).

- [ ] **Step 1: Failing tests**
  - `tests/format.test.js`: `errorMessage('not_member')` liefert den Text aus Global Constraints.
  - `tests/optimistic.test.js`: `savedPointEffect({ status: 'offen' }) === 'open'`, `savedPointEffect({ status: 'bestätigt' }) === 'counted'`.
  - `tests/sw.test.js`: Cache ist `x-punkt-v16` (Testname entsprechend).

- [ ] **Step 2: Run** `npm test` — Expected: genau diese drei Tests FAIL.

- [ ] **Step 3: Umsetzen**
  - `format.js`: Text für `not_member`. `optimistic.js`: `savedPointEffect`. `sw.js`: `x-punkt-v16`.
  - `openNewCategory`: Abschnitt „Wer macht mit?“ mit Häkchen-Chips aller Nutzer außer einem selbst (aus `usersCache`, ggf. `loadUsers()` anstoßen), Hinweis „Du bist automatisch dabei.“; `members` an `createCategory` übergeben.
  - `drawCategory`: Für `isMember === false` statt Vergeben-Button ein Hinweis „Du bist in dieser Kategorie kein Mitglied – du kannst zuschauen und reagieren.“; für Mitglieder unter der Rangliste ein Button „＋ Leute hinzufügen“ (nur wenn es Nicht-Mitglieder gibt).
  - Sheet „Leute hinzufügen“: Häkchen-Chips aller Nicht-Mitglieder → `addMembers`; danach Kategorie neu laden.
  - `openGiveDialog`: Empfänger = `members` ohne einen selbst (statt aller Nutzer); Hinweistext „Zählt, sobald jemand Unbeteiligtes bestätigt.“ nur bei `needsApproval`, sonst „Zählt sofort.“
  - `savePoints`: bei `savedPointEffect(saved) === 'counted'` nicht in `cached.open` einfügen (Neuladen zeigt ihn im Verlauf).
  - Fehler `not_member` beim Vergeben/Bestätigen: Meldung (bestehender Mechanismus) und Kategorie neu laden.

- [ ] **Step 4: Run** `npm test` — Expected: alle grün.

- [ ] **Step 5: Browser-Check** (`node dev/server.js`, Mobil-Viewport 375×812, Daten per `/api` anlegen):
  - Kategorie mit Häkchen für Ben erstellen → Rangliste zeigt nur Anna + Ben; Vergeben an Ben → erscheint sofort im Verlauf, nicht unter „Wartet“.
  - Als Anna Carla hinzufügen → Rangliste mit drei; neue Vergabe landet unter „Wartet“.
  - Als Dora (Nicht-Mitglied) → Hinweis statt Vergeben-Button, keine Bestätigen-Knöpfe, Reagieren geht.

- [ ] **Step 6: Commit**
```bash
git add app tests
git commit -m "App: Mitglieder beim Erstellen, Hinzufügen und Vergeben"
```

### Task 3: Verwaltung — Mitglieder pro Kategorie

**Files:**
- Modify: `app/admin.js`
- Test: Browser-Check (die Verwaltung hat keine Unit-Tests; Logik liegt im Worker, getestet in Task 1)

**Interfaces:**
- Consumes: `adminOverview.categories[].members`, `adminAddMembers`, `adminRemoveMember` aus Task 1.

- [ ] **Step 1: Umsetzen** — In `drawOverview` je Kategorie ein Link „Mitglieder (N)“; Sheet `membersSheet(category)` im Stil der bestehenden Sheets: Liste der Mitglieder mit „Entfernen“ (Rückfrage per `confirm`: „<Name> aus „<Kategorie>“ entfernen? Seine Punkte bleiben im Verlauf.“), darunter Häkchen-Chips aller übrigen Nutzer und Button „Hinzufügen“; nach jeder Aktion Liste aus der Antwort neu zeichnen und Übersicht aktualisieren.

- [ ] **Step 2: Run** `npm test` — Expected: alle grün.

- [ ] **Step 3: Browser-Check** — als Admin: Mitglied entfernen (confirm per JS überschreiben), Person hinzufügen; Kategorie-Seite zeigt danach die geänderte Rangliste.

- [ ] **Step 4: Commit**
```bash
git add app/admin.js
git commit -m "Verwaltung: Mitglieder pro Kategorie"
```
