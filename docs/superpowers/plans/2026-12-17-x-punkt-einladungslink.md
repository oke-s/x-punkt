# Einladungslink Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Der Admin legt Personen nur mit Namen an und schickt einen persönlichen Einmal-Link, über den die Person ihr Passwort setzt; derselbe Link dient bei „Passwort vergessen“.

**Architecture:** Neue D1-Tabelle `invites` speichert nur den SHA-256 des Link-Tokens. Neues Worker-Modul `worker/invites.js` mit zwei öffentlichen Aktionen (`inviteInfo`, `redeemInvite`) und zwei Admin-Aktionen (`adminInviteUser`, `adminCreateLink`). Die App bekommt die Route `#/einladung/<token>` und reine Helfer in `app/invite.js`; die Verwaltung ersetzt „Person anlegen“/„Passwort setzen“ durch Einladen/Link.

**Tech Stack:** Cloudflare Worker + D1 (ESM, `worker/`), Vanilla-ES-Module-PWA (`app/`), Tests mit `node:test` (`npm test`), lokale D1 über `dev/d1.js`.

**Spec:** `docs/superpowers/specs/2026-12-17-x-punkt-einladungslink-design.md`

## Global Constraints

- Link gilt **7 Tage** (`expires_at = now + 7 * 24 h`) und **einmal**; abgelaufen heißt `now >= expires_at`.
- Gespeichert wird nur `sha256Hex(token)`; Token = `deps.uuid() + deps.uuid()` (wie Sitzungs-Token).
- Der Link-Token heißt im Request-Body **`invite`** – `token` ist das Sitzungs-Token.
- Ein neuer Link für eine Person löscht ihre unbenutzten älteren Links.
- Einlösen setzt Passwort (neues Salt), leert alte Sitzung, gibt neue aus. Antwort wie `login`: `{ token, username, admin }`.
- Passwort: nicht leer, ≤ 100 Zeichen. Name: getrimmt, nicht leer, ≤ 30 Zeichen, eindeutig über `nameKey`.
- Neue Fehlercodes und App-Texte: `invite_invalid` → `'Dieser Link gilt nicht mehr. Frag nach einem neuen.'`; `duplicate_name` → `'Diesen Namen gibt es schon.'`
- Link-Format: `<origin><pathname>#/einladung/<token>`.
- SW-Cache: `x-punkt-v17`, `invite.js` in SHELL.
- D1-Regeln: keine Booleans binden, nie `bind(undefined)`; `batch` ist atomar.
- Commit-Nachrichten deutsch, enden mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Derselbe Link wird zweimal gleichzeitig eingelöst (Doppeltipp, zwei Geräte): genau ein Erfolg, der andere bekommt `invite_invalid`.
2. Link wird geöffnet, während auf dem Gerät jemand anderes angemeldet ist: neue Sitzung ersetzt die alte, keine zwischengespeicherten Daten der vorherigen Person bleiben sichtbar.
3. „Passwort vergessen“ für eine angemeldete Person: nach dem Einlösen ist ihr altes Sitzungs-Token ungültig (`unauthorized`).
4. Älterer Link nach einem neueren für dieselbe Person: `invite_invalid`.
5. Einladen mit unbekannter Kategorie-ID: `invalid_input`, und es wird **keine** Person angelegt.

---

### Task 1: Worker — Einladungen

**Files:**
- Create: `worker/migrations/0004_invites.sql`, `worker/invites.js`
- Modify: `worker/db.js`, `worker/actions.js`, `worker/admin.js`, `worker/rules.js`
- Test: `tests/worker/invites.test.js` (neu), `tests/worker/admin.test.js` (Overview-Form)

**Interfaces:**
- Produces (API, von Task 2 und 3 genutzt):
  - `inviteInfo({ invite })` (ohne Login) → `{ username, reset: boolean }` (`reset` = Person hat schon ein Passwort); unbekannt/benutzt/abgelaufen → `invite_invalid`.
  - `redeemInvite({ invite, password })` (ohne Login) → `{ token, username, admin }`; Fehler `invite_invalid`, `invalid_input`.
  - `adminInviteUser({ username, categoryIds?: string[] })` → `{ username, invite, expiresAt }`; Fehler `invalid_input` (Name, `categoryIds` kein Array/unbekannte ID), `duplicate_name`.
  - `adminCreateLink({ username })` → `{ username, invite, expiresAt }`; `not_found`.
  - `adminOverview` → `users[].invited: boolean` (= kein Passwort gesetzt).
- Produces (db.js): `replaceInvite(db, { tokenHash, username, createdAt, expiresAt }) → Promise<void>` (ein `batch`: unbenutzte Links der Person löschen, neuen einfügen); `inviteByHash(db, tokenHash) → Promise<row|null>`; `markInviteUsed(db, tokenHash, at) → Promise<boolean>` (`UPDATE … WHERE token_hash = ? AND used_at = ''`, true nur bei `changes === 1`).
- Produces (rules.js): `MAX_USERNAME = 30`, `MAX_PASSWORD = 100`, `cleanPassword(raw) → string|null` (aus `admin.js` hierher verschoben).

- [ ] **Step 1: Failing tests schreiben** in `tests/worker/invites.test.js` (Setup: Anna Admin, Ben; Kategorien `c1`, `c2`; `now` steuerbar):
  - `admin invites a person without password` — `adminInviteUser({ username: 'Dora', categoryIds: ['c1'] })` → `ok`, `invite` nicht leer, `expiresAt === '2026-12-22T12:00:00.000Z'` bei `now = '2026-12-15T12:00:00.000Z'`; `listUsers` enthält `Dora`; `getCategory(c1).members` enthält `Dora`, `c2` nicht; `login('Dora', 'x')` → `bad_login`; `adminOverview` → Dora `invited: true`, Ben `invited: false`.
  - `invite stores only the hash` — Zeile in `invites` hat `token_hash === sha256Hex(invite)` und keine Spalte mit dem Klartext.
  - `inviteInfo shows name and reset flag` — für Dora `{ username: 'Dora', reset: false }`; nach `adminCreateLink({ username: 'Ben' })` für Ben `reset: true`.
  - `redeem sets password and logs in` — `redeemInvite({ invite, password: 'geheim' })` → `{ token, username: 'Dora', admin: false }`; Token funktioniert für `whoami`; `login('Dora','geheim')` ok; `adminOverview` → Dora `invited: false`.
  - `link works only once` — zweites `redeemInvite` → `invite_invalid`; `inviteInfo` → `invite_invalid`.
  - `parallel redeem: exactly one wins` — `Promise.all` zweier `redeemInvite` → genau ein `ok`.
  - `expired link is invalid` — `now` auf `expiresAt` setzen → `inviteInfo` und `redeemInvite` → `invite_invalid`.
  - `newer link replaces older` — zweimal `adminCreateLink({ username: 'Ben' })`; erster Link → `invite_invalid`, zweiter ok.
  - `reset ends old sessions` — Ben eingeloggt; Link für Ben einlösen; altes Ben-Token → `whoami` `unauthorized`; neues ok.
  - `unknown invite and bad password` — `inviteInfo({ invite: 'nope' })` → `invite_invalid`; `redeemInvite` mit `password: ''` bzw. 101 Zeichen → `invalid_input`, Link bleibt gültig.
  - `invite input checks` — Name `''`, 31 Zeichen → `invalid_input`; `'ben'` → `duplicate_name`; `categoryIds: ['nope']` → `invalid_input` **und** `listUsers` unverändert; `categoryIds: 'c1'` → `invalid_input`.
  - `only admins` — Ben ruft `adminInviteUser`/`adminCreateLink` → `not_allowed`; `adminCreateLink({ username: 'Zoe' })` → `not_found`.
- [ ] **Step 2: Tests laufen lassen** — Run: `node --test tests/worker/invites.test.js` — Expected: FAIL (`unknown_action`).
- [ ] **Step 3: Migration** `0004_invites.sql`: `invites(token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT NOT NULL DEFAULT '')` plus Index auf `username`.
- [ ] **Step 4: Implementieren.** db.js-Funktionen wie oben; `worker/invites.js` exportiert `inviteInfo`, `redeemInvite` (in `ACTIONS` mit `needsAuth = false`) und `inviteUser`, `createLink` (in `ADMIN_ACTIONS` als `adminInviteUser`, `adminCreateLink`, damit der Admin-Guard greift). Einlösen: Link per Hash laden und prüfen → Passwort prüfen → `markInviteUsed`; nur bei `true` Passwort/Salt setzen und neues Sitzungs-Token schreiben (`updateUser` mit `salt`, `hash`, `token`). Einladen: alle Eingaben (inkl. jeder `categoryId` per `categoryById`) prüfen, **bevor** `insertUser` läuft; dann `addMembers(db, id, [name], me.username, now)` je Kategorie und `replaceInvite`. `overview` ergänzt `invited: !u.hash`.
- [ ] **Step 5: Tests** — Run: `npm test` — Expected: alle grün (Overview-Erwartung in `admin.test.js` um `invited` ergänzt).
- [ ] **Step 6: Commit** — `Worker: Einladungslinks`

### Task 2: App — Link einlösen

**Files:**
- Create: `app/invite.js`
- Modify: `app/api.js`, `app/app.js`, `app/format.js`, `app/sw.js`
- Test: `tests/invite.test.js` (neu), `tests/format.test.js`, `tests/sw.test.js`

**Interfaces:**
- Consumes: `inviteInfo`, `redeemInvite` aus Task 1.
- Produces (`app/invite.js`, von Task 3 genutzt):
  - `inviteFromHash(hash: string) → string|null` — `'#/einladung/abc'` → `'abc'` (URL-dekodiert); sonst `null`; leerer Token → `null`.
  - `inviteLink(base: string, invite: string) → string` — `base` ohne Hash + `'#/einladung/' + encodeURIComponent(invite)`; ein vorhandener `#…` in `base` wird abgeschnitten.
  - `shareText(name: string, link: string) → string` — `` `Hallo ${name}, hier ist dein Link für X-Punkt: ${link}` ``.
- Produces (`app/api.js`): `redeemInvite(invite, password) → Promise<{token, username, admin}>` — speichert die Sitzung genau wie `login` (Caches leeren, `xp_token`/`xp_user`/Admin setzen); gemeinsamer Helfer statt Kopie.

- [ ] **Step 1: Failing tests:** `tests/invite.test.js` für die drei Helfer (inkl. `inviteFromHash('#/k/x') === null`, `inviteFromHash('#/einladung/') === null`, `inviteLink('https://a.b/x-punkt/#/admin', 'a b') === 'https://a.b/x-punkt/#/einladung/a%20b'`); `format.test.js`: `errorMessage('invite_invalid')`, `errorMessage('duplicate_name')` mit den Texten aus Global Constraints; `sw.test.js`: `x-punkt-v17`, `invite.js` in SHELL.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL in genau diesen Tests.
- [ ] **Step 3: Implementieren.** Helfer, Texte, SW. In `route()` **vor** der Login-Prüfung: `inviteFromHash(location.hash)` → `renderInvite(invite)` (Topbar aus, wie Login). `renderInvite`: `inviteInfo` laden (Ladehinweis); Erfolg → Überschrift `Hallo <Name>`, Text `Setz dein Passwort für X-Punkt.` bzw. bei `reset` `Setz ein neues Passwort.`, zwei Passwortfelder (`autocomplete="new-password"`, ein verstecktes `username`-Feld mit dem Namen für Passwort-Manager), Knopf `Passwort speichern`; ungleiche Felder → `Die Passwörter stimmen nicht überein.` ohne Anfrage. Nach `redeemInvite`: `resetSession()`, `history.replaceState(null, '', '#/')`, `route()`. Fehler beim Laden → Text aus `errText` und Link `Zur Anmeldung` (`#/`).
- [ ] **Step 4: Run** `npm test` — Expected: grün.
- [ ] **Step 5: Im Browser prüfen** (`node dev/server.js`, Link per Admin-Aktion im Dev-Server erzeugen): Einlösen, danach Startseite als neue Person; derselbe Link erneut → Fehlertext; Link öffnen, während Anna angemeldet ist → danach angemeldet als neue Person.
- [ ] **Step 6: Commit** — `App: Einladungslink einlösen`

### Task 3: Verwaltung — Einladen und Links

**Files:**
- Modify: `app/admin.js`

**Interfaces:**
- Consumes: `adminInviteUser`, `adminCreateLink`, `users[].invited` (Task 1); `inviteLink`, `shareText` (Task 2).

- [ ] **Step 1: Umbauen.**
  - Personenliste: `<small>eingeladen</small>` bei `invited`; Knopf `Passwort setzen` wird `Link zum Passwort setzen` (ruft `adminCreateLink`). `Überall abmelden` bleibt.
  - `＋ Person anlegen` wird `＋ Person einladen`: Sheet mit Name und Kategorie-Chips (Checkboxen wie im Mitglieder-Sheet, keine vorausgewählt) → `adminInviteUser`.
  - Beide führen zur selben Link-Ansicht im Sheet: Überschrift mit Namen, Link in einem schreibgeschützten Feld, `Gilt 7 Tage, einmal.`, Knöpfe `Kopieren` (`navigator.clipboard.writeText`, danach Text `Kopiert`) und `Teilen` (nur wenn `navigator.share` existiert; `{ text: shareText(name, link) }`). Link = `inviteLink(location.href, invite)`. Beim Schließen `clearCaches()` und `overview()`.
  - `newUserSheet` und `passwordSheet` entfallen.
- [ ] **Step 2: Run** `npm test` — Expected: grün (Syntax-Test deckt `admin.js`).
- [ ] **Step 3: Im Browser prüfen:** Person mit einer Kategorie einladen → Link-Ansicht, „eingeladen“ in der Liste, Person in der Kategorie sichtbar; Link in neuem Tab einlösen → „eingeladen“ verschwindet; `Link zum Passwort setzen` für Ben → Link einlösen setzt neues Passwort.
- [ ] **Step 4: Commit** — `Verwaltung: Personen per Link einladen`
