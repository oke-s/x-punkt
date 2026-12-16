# Cloudflare-Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Das Backend zieht vom Apps Script auf einen Cloudflare Worker mit D1. Alle Funktionen bleiben gleich, dazu kommen eine Admin-Seite und ein verlustfreier Umzug.

**Architecture:**
- Neuer Ordner `worker/` mit ESM-Modulen:
  - `rules.js`: reine Regeln, aus `backend/logic.js` übernommen;
  - `db.js`: alle SQL-Abfragen;
  - `actions.js`: Nutzer-Aktionen;
  - `admin.js`: Admin-Aktionen;
  - `importer.js`: Import;
  - `index.js`: der `fetch`-Handler.
- Alle Datenzugriffe gehen über ein D1-kompatibles Objekt `db`. In Tests und im Dev-Server ist das `dev/d1.js`, ein Adapter auf `node:sqlite`. So läuft das echte SQL lokal ohne Cloudflare.
- Das alte `backend/` bekommt nur Export und Nur-lesen-Modus.

**Tech Stack:**
- Cloudflare Workers + D1;
- `wrangler` 4 (nur im GitHub-Workflow via `cloudflare/wrangler-action@v3`);
- Node ≥ 23.4 (`node:sqlite`, `require(esm)`);
- `node:test`;
- Vanilla-ES-Module.

**Spec:** `docs/superpowers/specs/2026-12-16-x-punkt-cloudflare-backend-design.md`

## Global Constraints

- **Request-Format unverändert:** `POST` mit JSON-Body `{ action, token, ... }`, Content-Type `text/plain` vom Client. Antwort immer HTTP 200 mit `{ ok: true, data }` oder `{ ok: false, error }`.
  - CORS: `Access-Control-Allow-Origin: *`; `OPTIONS` beantworten (Methods `POST`, Headers `Content-Type`).
- **Alle heutigen Fehlercodes und Regeln bleiben**, die Werte aus `backend/logic.js` gelten:
  - `MAX_CATEGORY_NAME` 40, `MAX_AMOUNT` 1000, `MAX_REASON` 140;
  - `MAX_PROOFS` 5, `MAX_PROOF_CHARS` 700000, `JPEG_BASE64`-Regex;
  - Emoji-Regeln (`cleanEmoji`), `computeRanking`, `newestFirst`;
  - Status-Werte `offen`, `bestätigt`, `abgelehnt`, `zurückgezogen`; leerer Status zählt als bestätigt.
- **Neue Fehlercodes:**
  - `maintenance` mit Text exakt: „Gerade wird umgezogen – bitte in ein paar Minuten nochmal.“
  - Admin ohne Recht: `not_allowed` (gibt es schon).
- **Passwort-Hash:** `sha256Hex(salt + ':' + password)` (Hex, UTF-8) via `crypto.subtle`; Salt = `crypto.randomUUID()`; neuer Token = zwei `randomUUID()` aneinander (wie heute).
  - Klartext-Passwörter werden nie gespeichert. Eine Spalte `password` gibt es in D1 nicht.
- **Namensvergleich:** `name_key = name.trim().toLowerCase()` in JS berechnet (nicht SQL `lower()`, das nur ASCII kann), mit `UNIQUE` in `users` und `categories`.
- **Gleichzeitigkeit nur über bedingtes SQL, nie „lesen, dann schreiben“:**
  - Entscheiden/Zurückziehen: `UPDATE … WHERE id=? AND status='offen'`, `meta.changes === 0` ergibt `already_decided`.
  - Bild: `INSERT … SELECT … WHERE (SELECT count(*) FROM proofs WHERE point_id=?) < 5`, 0 Änderungen ergibt `too_many_proofs`.
  - Kategorie bzw. Person: `INSERT … ON CONFLICT(name_key) DO NOTHING`, 0 Änderungen ergibt `duplicate`.
- **Bilder** liegen als Base64-Text in `proofs.data` (kein Dekodieren: spart CPU, Gratis-Tarif hat 10 ms CPU pro Anfrage).
  - Listen-Abfragen selektieren `data` nie mit.
  - Werte immer gebunden (`?`), nie im SQL-Text (D1: max. 100 KB SQL, 2 MB pro Wert).
- **Keine Abfrage liest eine ganze Tabelle**, außer `users` und `categories` (klein). Punkte und Bilder immer über `category_id` bzw. `point_id` mit Index.
- **Import-Zustand** steht in `meta` (`import_done` = `'1'`). Solange er fehlt, antworten alle Aktionen außer den Import-Aktionen mit `maintenance`.
- **Service Worker:** `CACHE` wird `x-punkt-v12`, `admin.js` kommt in `SHELL`.
- **Dev-Server und Tests:** brauchen keinen Cloudflare-Account. Seed: Anna (Admin), Ben, Carla, alle mit Passwort „test“; Import im Dev als abgeschlossen markiert.

## Review Focus

1. **Zwei gleichzeitige Entscheidungen** über denselben Punkt (`Promise.all`): genau eine gewinnt, die andere bekommt `already_decided`. Test in Task 2.
2. **Sechs gleichzeitige Bild-Uploads** auf einen Punkt mit 4 Bildern: genau einer klappt, fünf bekommen `too_many_proofs`. Test in Task 3.
3. **Migrierte Nutzer:**
   - Mit `salt`/`hash`/`token` sind sie ohne erneutes Login angemeldet.
   - Mit Klartext-Passwort können sie sich nach dem Import damit einloggen.
   - Test in Task 5.
4. **Jede Admin-Aktion** mit dem Token eines Nicht-Admins ergibt `not_allowed`, und es ändert sich nichts. Test in Task 4.
5. **Umlaute im Namensvergleich:** „Äpfel“ und „äpfel“ ergeben `duplicate`, bei Kategorien und Personen (Admin legt an). Tests in Tasks 2 und 4.

---

### Task 1: D1-Adapter, Schema, Datenzugriff

**Files:**
- Create:
  - `dev/d1.js`
  - `worker/migrations/0001_init.sql`
  - `worker/db.js`
  - `worker/rules.js`
  - `tests/worker/helpers.js`
  - `tests/worker/db.test.js`
- Modify: `package.json` (Test-Glob um `tests/worker/*.test.js` erweitern, `"engines": { "node": ">=23.4" }`)

**Interfaces:**
- Produces:
  - `createD1(path = ':memory:') → db` (CommonJS in `dev/d1.js`). D1-Teilmenge:
    - `db.prepare(sql).bind(...v)` mit `.first(col?)`, `.all() → { results }` und `.run() → { meta: { changes } }`;
    - `db.batch(stmts)` als eine Transaktion, Rollback bei Fehler;
    - `bind(undefined)` wirft (wie D1).
    - Alle Methoden liefern Promises.
  - `applyMigrations(db)` (in `dev/d1.js`): führt alle `worker/migrations/*.sql` aus.
  - **Schema:**
    - `users(username PK, name_key UNIQUE, salt, hash, token, is_admin INTEGER DEFAULT 0)`, Index `token`.
    - `categories(id PK, name, name_key UNIQUE, created_by, created_at, emoji DEFAULT '')`.
    - `points(id PK, category_id, from_user, to_user, amount INTEGER, reason, created_at, status DEFAULT '', decided_by DEFAULT '', decided_at DEFAULT '')`, Indizes `category_id` und `status`.
    - `proofs(id PK, point_id, uploaded_by, created_at, data TEXT)`, Index `point_id`.
    - `meta(key PK, value)`.
  - `worker/rules.js` (ESM): übernimmt unverändert aus `backend/logic.js`:
    - `normName`, `cleanCategoryName`, `labelOf`, `cleanEmoji`, `parseAmount`, `computeRanking`, `newestFirst`, `isCounted`, `isInvolved`;
    - die Konstanten aus Global Constraints;
    - plus `nameKey(s)`.
  - `worker/db.js` (ESM), async-Funktionen mit `db` als erstem Parameter:
    - `userByToken`, `userByName`, `listUsers`, `updateUser(db, username, fields)`, `insertUser` (gibt `false` bei Duplikat);
    - `listCategories`, `categoryById`, `insertCategory` (`false` bei Duplikat), `openCountsFor(db, username) → { [categoryId]: n }`;
    - `pointsOfCategory`, `pointById`, `insertPoint`;
    - `decidePoint(db, id, status, by, at) → boolean` (nur aus `offen`);
    - `proofsOfCategory(db, categoryId) → [{ id, point_id, uploaded_by, created_at }]`;
    - `insertProofLimited(db, proof) → boolean`, `proofById(db, id, withData)`, `deleteProof`;
    - `getMeta`, `setMeta`.

- [ ] **Step 1: Failing tests** `tests/worker/db.test.js`, gegen `createD1()` + `applyMigrations`:
  - `adapter batch rolls back on error`
  - `insertCategory rejects same name_key incl. umlauts` (Äpfel/äpfel)
  - `decidePoint only from offen` (zweiter Aufruf `false`)
  - `insertProofLimited stops at 5`
  - `proof lists never include data`
  - `openCountsFor excludes own involvement`
- [ ] **Step 2:** `npm test` → Expected: FAIL (Module fehlen).
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS, alte Tests unverändert grün.
- [ ] **Step 5: Commit** `Worker: D1-Schema und Datenzugriff`

### Task 2: Nutzer-Aktionen (ohne Bilder)

**Files:**
- Create:
  - `worker/actions.js`
  - `tests/worker/auth.test.js`
  - `tests/worker/categories.test.js`
  - `tests/worker/points.test.js`
  - `tests/worker/approval.test.js`
- Modify: `tests/worker/helpers.js`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `handle(body, env, deps) → Promise<{ok,…}>` in `worker/actions.js`.
    - `env = { DB }`.
    - `deps = { now(), uuid(), sha256Hex(s) → Promise<string> }`.
    - Aktionen: `login`, `whoami` (neu: `{ username, admin }`), `listUsers`, `listCategories`, `createCategory`, `getCategory`, `addPoints`, `decidePoint`, `withdrawPoint`.
    - Ausnahmen werden zu `server_error`, unbekannte Aktionen zu `unknown_action`.
    - `login` liefert `{ token, username, admin }`.
  - `tests/worker/helpers.js`: `setupWorker({ users, … }) → { db, deps, call(action, params, token) }`, `loginAs(username, password) → token`.

- [ ] **Step 1: Failing tests:** Die heutigen Tests aus `tests/auth|categories|points|approval.test.js` werden 1:1 nach `tests/worker/` portiert: gleiche Namen, gleiche erwarteten Werte, `await` ergänzt. Dazu:
  - `whoami reports admin flag`
  - `parallel decisions: exactly one wins` (zweimal `decidePoint` über `Promise.all` → genau ein `ok`, ein `already_decided`)
  - `parallel createCategory with same name: one duplicate`
  - `category duplicate with umlauts`
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren. Die Struktur der Antworten bleibt identisch zu `backend/logic.js`, also Feldnamen und Sortierung. `getCategory` liest nur Punkte und Bilder der Kategorie.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Worker: Login, Kategorien, Punkte, Bestätigung`

### Task 3: Beweisbilder

**Files:**
- Create: `tests/worker/proofs.test.js`
- Modify: `worker/actions.js`

**Interfaces:**
- Produces: Aktionen `addProof`, `getProof` (`{ id, mime: 'image/jpeg', data }`), `deleteProof`. Gleiche Regeln und Fehlercodes wie heute.
- [ ] **Step 1: Failing tests:**
  - Port von `tests/proofs.test.js`; Drive-spezifische Asserts (`trashFile`) werden zu „Zeile samt Daten weg“.
  - `six parallel uploads on a point with 4 proofs: exactly one succeeds`
  - `getCategory proofs never carry data`
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Worker: Beweisbilder in D1`

### Task 4: Admin-Aktionen

**Files:**
- Create:
  - `worker/admin.js`
  - `tests/worker/admin.test.js`
- Modify: `worker/actions.js` (Admin-Aktionen einhängen)

**Interfaces:**
- Produces: Aktionen, alle mit Token. Wer nicht `is_admin = 1` hat, bekommt `not_allowed`.
  - `adminOverview → { users: [{ username, admin, loggedIn }], categories: [{ id, name, label, emoji, points }] }`
  - `adminCreateUser { username, password }`:
    - Name getrimmt, 1–30 Zeichen;
    - Passwort 1–100 Zeichen;
    - `duplicate` bei gleichem `name_key`.
  - `adminSetPassword { username, password }`: neuer Salt und Hash, Token leeren.
  - `adminLogout { username }`: Token leeren.
  - `adminListPoints { categoryId } → [{ id, from, to, amount, reason, created_at, status, decided_by, proofs: [{ id, uploaded_by, created_at }] }]`, neueste zuerst.
  - `adminUpdatePoint { id, amount?, status? }`:
    - `amount` über `parseAmount`;
    - `status` ∈ `offen|bestätigt|abgelehnt`;
    - bei `offen` werden `decided_by`/`decided_at` geleert, sonst auf Admin und jetzt gesetzt.
  - `adminDeletePoint { id }`: löscht Punkt und Bilder in einem `batch`.
  - `adminDeleteProof { id }`.
  - `adminRenameCategory { id, name }`: Regeln wie `createCategory`, `duplicate`.
  - `adminSetEmoji { id, emoji }`: `cleanEmoji`, `invalid_emoji`.
  - `adminDeleteCategory { id }`: Kategorie, Punkte und Bilder in einem `batch`.
- [ ] **Step 1: Failing tests:** je Aktion ein Erfolgsfall, plus:
  - `every admin action is not_allowed for normal users and changes nothing` (Schleife über alle Aktionsnamen, danach DB-Zählung unverändert)
  - `setPassword logs the person out and new password works`
  - `admin status override works on involved and decided points`
  - `createUser duplicate with umlauts`
  - `deleteCategory removes points and proofs`
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Worker: Admin-Aktionen`

### Task 5: Import, Wartungsmodus, Worker-Einstieg, Dev-Server, Deploy

**Files:**
- Create:
  - `worker/importer.js`
  - `worker/index.js`
  - `wrangler.toml`
  - `scripts/import.js`
  - `.github/workflows/worker.yml`
  - `tests/worker/import.test.js`
  - `tests/worker/index.test.js`
- Modify:
  - `dev/server.js` (nutzt `worker/index.js`-Handler mit `createD1()` und Seed; `DELAY` Default 0)
  - `package.json` (`"import": "node scripts/import.js"`)

**Interfaces:**
- Produces:
  - **`worker/index.js`:** `export default { fetch(request, env) }`.
    - CORS und `OPTIONS` wie in Global Constraints.
    - Ungültiges JSON ergibt `invalid_input`.
    - Ohne `meta.import_done` antwortet alles außer `import*` mit `maintenance`.
    - Exportiert zusätzlich `handleJson(body, env)` für Tests und Dev-Server.
  - **Import-Aktionen** (`env.IMPORT_KEY` muss `body.importKey` entsprechen, sonst `not_allowed`; nach `import_done` immer `not_allowed`):
    - `importReset`: leert alle Tabellen.
    - `importPut { table: 'users'|'categories'|'points'|'proofs', rows }`: `INSERT OR REPLACE`.
      - Bei `users`: `name_key` setzen.
      - `password` ohne `hash` wird gehasht, dabei Salt neu und `password` verworfen.
      - `admin`-Namen über `importPut` mit `{ admin: true }` je Zeile.
    - `importCount → { users, categories, points, proofs }`.
    - `importFinish`: setzt `import_done`.
  - **`scripts/import.js <Ordner> --url <Worker-URL> --admin <Name>`:**
    - Liest den Ordner, den der Export erzeugt: `daten.json` plus `bilder-*.json`, jeweils `[{ id, data }]`.
    - Fragt den Import-Schlüssel interaktiv ab (nicht als Argument, damit er nicht in der Shell-Historie landet).
    - Schickt Portionen von max. 4 MB.
    - Vergleicht `importCount` mit dem Export.
    - Bei Gleichheit fragt es „Abschließen? (j/n)“ und ruft `importFinish`; sonst nennt es die Abweichung und beendet sich mit Code 1.
    - Erneuter Lauf ist ohne Schaden möglich (Option `--reset` für einen Neustart).
  - **`wrangler.toml`:**
    - `name = "x-punkt"`, `main = "worker/index.js"`, `compatibility_date = "2026-12-01"`;
    - `[[d1_databases]] binding = "DB"`, `database_name = "x-punkt"`, `database_id = "HIER-EINTRAGEN"`, `migrations_dir = "worker/migrations"`.
  - **`.github/workflows/worker.yml`:**
    - Läuft bei Push auf `main` mit Änderungen in `worker/**` oder `wrangler.toml`.
    - Schritte: `npm test` (Node 24), dann `wrangler d1 migrations apply x-punkt --remote`, dann `wrangler deploy`.
    - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
    - Überspringt den Deploy mit Hinweis, solange `database_id` noch `HIER-EINTRAGEN` ist.
- [ ] **Step 1: Failing tests:**
  - `import.test.js`:
    - `wrong key is not_allowed`
    - `normal actions answer maintenance before finish`
    - `put is idempotent`
    - `reset clears`
    - `migrated user with hash and token stays logged in`
    - `plaintext user is hashed and can log in`
    - `finish locks import for good`
    - `admin flag set via import`
  - `index.test.js`:
    - `OPTIONS answers CORS`
    - `invalid JSON gives invalid_input`
    - `POST routes to handler with CORS header`
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS. `npm run dev` startet, Login „Anna/test“ klappt per `curl -s -X POST localhost:8787/api -d '{"action":"login","username":"Anna","password":"test"}'` → `"ok":true` mit `"admin":true`.
- [ ] **Step 5: Commit** `Worker: Import, Einstieg, Dev-Server, Deploy-Workflow`

### Task 6: Altes Backend – Export und Nur-lesen-Modus

**Files:**
- Modify:
  - `backend/logic.js`
  - `backend/Code.js`
  - `tests/auth.test.js`
  - `tests/code.test.js`
  - `tests/helpers.js`

**Interfaces:**
- Produces:
  - **Nur-lesen-Modus:** `deps.readOnly` (boolean, in Apps Script aus Script Property `READ_ONLY` = `'1'`).
    - Ist er gesetzt, ergeben alle schreibenden Aktionen sowie `addProof` und `deleteProof` `maintenance`.
    - `login` ergibt `maintenance` nur, wenn es schreiben müsste (kein Token oder Klartext-Passwort).
  - **Editor-Funktion `exportAll()`:**
    - Setzt `READ_ONLY`.
    - Legt im Drive den Ordner „X-Punkt Export“ an.
    - Schreibt `daten.json` mit `{ users, categories, points, proofs }`: Nutzer mit `password`, `salt`, `hash`, `token`; Beweise ohne `file_id`. Alles kommt aus `createSheetStore`.
    - Schreibt danach Bilder in Dateien `bilder-<n>.json` (je max. 40 Bilder). Ein Durchgang endet nach 4,5 Minuten.
    - Der Fortschritt (Index des nächsten Bildes) steht in Script Property `EXPORT_NEXT`.
    - Logt am Ende „fertig“ oder „bitte nochmal ausführen“.
- [ ] **Step 1: Failing tests:**
  - `tests/auth.test.js`:
    - `readOnly: login with token works`
    - `readOnly: first login gives maintenance`
  - `tests/code.test.js`:
    - `readOnly blocks writes and proof changes`
    - `exportAll writes data and image files in resumable passes` (Fake-DriveApp/PropertiesService wie bestehende Tests; Zeitlimit über injizierbare Uhr)
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Altes Backend: Export und Nur-lesen-Modus für den Umzug`

### Task 7: App – Wartungsmeldung, Admin-Seite

**Files:**
- Create: `app/admin.js`
- Modify:
  - `app/app.js`
  - `app/format.js`
  - `app/styles.css`
  - `app/sw.js`
  - `app/api.js`
  - `tests/format.test.js`
  - `tests/sw.test.js`

**Interfaces:**
- Consumes: Aktionen aus Tasks 2–4.
- Produces:
  - `errorMessage('maintenance')`.
  - `isAdmin()` in `api.js` (localStorage `xp_admin`):
    - gesetzt aus `login` und aus `whoami`;
    - `whoami` wird einmal pro App-Start im Hintergrund aufgerufen; ein Fehler ändert nichts;
    - `logout` löscht `xp_admin`.
  - Route `#/admin` → `renderAdmin` aus `app/admin.js`:
    - Ohne Admin-Recht zeigt sie die Fehlermeldung.
    - Im Topbar steht ein Link „Verwaltung“ nur bei `isAdmin()`.
  - **Admin-Seite**, Gestaltung im bestehenden Stil (Listen, Sheets, Buttons):
    - **Personen:** Liste mit „angemeldet“-Hinweis; Sheet „Person anlegen“; je Person „Passwort setzen“ und „Überall abmelden“.
    - **Kategorien:** Liste; je Kategorie Umbenennen, Emoji ändern (gleiche Auswahl wie beim Erstellen, plus „kein Emoji“) und Löschen. Löschen braucht eine Bestätigung mit Name und Punktzahl.
    - **Punkte einer Kategorie:** Liste mit Status; je Punkt Betrag ändern, Status setzen (offen/bestätigt/abgelehnt), Bilder ansehen/löschen, Punkt löschen. Löschen braucht eine Bestätigung.
    - Nach jeder Aktion werden die betroffenen Listen neu geladen, und die Caches `cats` und Kategorie werden verworfen (`clearCache`).
  - `sw.js`: `x-punkt-v12`, `admin.js` in `SHELL`.
- [ ] **Step 1: Failing tests:**
  - `errorMessage knows maintenance`
  - `sw shell lists admin.js` (in `tests/sw.test.js`, analog zu bestehenden SHELL-Prüfungen)
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Browser-Check** (`npm run dev`, 375×812):
  - Als Anna:
    - „Verwaltung“ sichtbar;
    - Person „Dora“ anlegen, als Dora einloggen;
    - als Anna Doras Passwort setzen → Dora ist abgemeldet;
    - Kategorie anlegen, umbenennen, Emoji ändern;
    - Punkt vergeben, Status auf bestätigt setzen → Rangliste zählt ihn;
    - Betrag ändern, Bild löschen, Punkt löschen, Kategorie löschen.
  - Als Ben: kein „Verwaltung“-Link; `#/admin` zeigt Fehlermeldung.
- [ ] **Step 6: Commit** `App: Admin-Seite und Wartungsmeldung`

### Task 8: README und Umzugsanleitung

**Files:** Modify `README.md`

- [ ] **Step 1:** README neu gliedern:
  - **Einrichtung Cloudflare** (einmalig):
    - Account anlegen;
    - D1-Datenbank `x-punkt` anlegen und ID melden bzw. in `wrangler.toml` eintragen;
    - API-Token (Rechte: Workers Scripts bearbeiten, D1 bearbeiten) und Account-ID als GitHub-Secrets;
    - Import-Schlüssel als Worker-Secret `IMPORT_KEY`.
  - **Umzug:**
    1. Altes Apps Script: `logic.js` und `Code.js` ersetzen, neue Version bereitstellen.
    2. `exportAll` ausführen, bis „fertig“.
    3. Ordner „X-Punkt Export“ herunterladen und entpacken.
    4. `npm run import -- <Ordner> --url <Worker-URL> --admin <Name>` ausführen.
    5. Mir die Worker-URL nennen: Ich stelle `app/config.js` um.
  - **Verwaltung:** ersetzt die Sheet-Tabelle durch die Admin-Seite.
  - **Sicherung:** D1 Time Travel, 7 Tage.
  - **Entwicklung:** `npm test`, `npm run dev`; Admin im Dev ist Anna.
  - Abschnitte „Update: …“ und Apps-Script-Einrichtung bleiben unter „Altes Backend (bis zum Umzug)“.
- [ ] **Step 2:** `npm test` → Expected: PASS.
- [ ] **Step 3: Commit** `README: Cloudflare-Einrichtung und Umzug`

Nicht in diesem Plan, sondern nach dem Umzug:
- `app/config.js` auf die Worker-URL umstellen (braucht die URL des Betreibers);
- danach `backend/` samt Tests entfernen.
