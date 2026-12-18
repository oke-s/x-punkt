# Glückwunsch-Dialog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wer seit dem letzten Mal Punkte bekommen hat, die zählen, sieht beim Öffnen/Zurückkehren einen Glückwunsch- bzw. Autsch-Dialog und kann ihn als Bild teilen.

**Architecture:** Neue Spalte `users.seen_until`; Worker-Aktionen `news` (neue zählende Punkte für mich über alle Kategorien) und `markSeen` (Zeitstempel vorrücken). Die App prüft beim Start und bei Sichtbarkeit (max. 1×/Minute), zeigt ein Sheet und meldet beim Schließen „gesehen“. Reine Helfer in `app/news.js`, Bild per Canvas in `app/shareimage.js`.

**Tech Stack:** Cloudflare Worker + D1 (`worker/`), Vanilla-ES-Module-PWA (`app/`), `node:test` (`npm test`), lokale D1 über `dev/d1.js`.

**Spec:** `docs/superpowers/specs/2026-12-18-x-punkt-glueckwunsch-design.md`

## Global Constraints

- „Neu für mich“ = `to_user` bin ich (über `nameKey`), `status = 'bestätigt'`, `decided_at > seen_until`. Punkte mit leerem `decided_at` sind nie neu.
- Erstes Mal (`seen_until = ''`): auf `now` setzen, leere Antwort, kein Dialog.
- `markSeen` rückt nur vor (nie zurück) und höchstens bis `now`.
- Höchstens 20 Punkte einzeln, Rest als `more`.
- Prüfen: beim Start (eingeloggt) und bei `visibilitychange` → sichtbar, höchstens einmal pro 60 000 ms; nicht auf `#/einladung/…`, nicht ohne Login, nicht, solange ein `dialog` offen ist.
- Texte: Summe ≥ 0 → `🎉 Glückwunsch!`, Summe < 0 → `😬 Autsch!`; Knöpfe `Ansehen`, `Teilen`, `Schließen`; Zeile je Punkt `+2 von Ben · 🍺 Bier` und darunter der Grund (falls vorhanden); Überlauf `und N weitere`.
- Konfetti nur bei Summe > 0 und nicht bei `prefers-reduced-motion: reduce`.
- Teilen-Bild immer hell; `navigator.share({ files })` wenn `navigator.canShare({ files })`, sonst Download `x-punkt.png`.
- SW-Cache: `x-punkt-v19`, `news.js` und `shareimage.js` in SHELL.
- D1-Regeln: keine Booleans binden, nie `bind(undefined)`.
- Commit-Nachrichten deutsch, enden mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Ein Punkt wird bestätigt, während der Dialog offen ist: Er erscheint beim nächsten Check (gesehen wird nur bis zum neuesten **gezeigten** Punkt).
2. Importierte Altpunkte (Status `''`, leeres `decided_at`) und offene/abgelehnte/zurückgezogene Punkte erscheinen nie.
3. Zweites Gerät: Nach Schließen auf Gerät A zeigt Gerät B beim nächsten Check nichts mehr.
4. Empfängername in anderer Schreibweise gespeichert (`'ben'`): wird trotzdem gefunden.
5. Dialog darf nicht über einem schon offenen Sheet (z. B. Vergeben) aufgehen und nicht in Schleife erneut aufgehen, wenn `markSeen` offline scheitert (dann erst beim nächsten Check nach 60 s).

---

### Task 1: Worker — neue Punkte und „gesehen“

**Files:**
- Create: `worker/migrations/0005_seen.sql`
- Modify: `worker/db.js`, `worker/actions.js`
- Test: `tests/worker/news.test.js` (neu)

**Interfaces:**
- Produces (API):
  - `news()` → `{ points: NewsPoint[], more: number, until: string, rank: { rank: number, of: number } | null }`; `NewsPoint = { id, categoryId, category: { name, label, emoji }, from, amount: number, reason, countedAt }`, neueste zuerst; `until` = `countedAt` des neuesten Punkts überhaupt (`''`, wenn keine); `rank` nur, wenn alle neuen Punkte aus einer Kategorie stammen und ich dort Mitglied bin (Platz aus `computeRanking` über Mitglieder und zählende Punkte; `of` = Anzahl Mitglieder).
  - `markSeen({ until })` → `{ until }` (gespeicherter Wert); `invalid_input`, wenn `until` kein nicht-leerer String ≤ 40 Zeichen.
- Produces (db.js): `newPointsFor(db, username, after) → Promise<row[]>` (Punkte + `categories.name`, `categories.emoji`, sortiert `decided_at DESC`), `setSeenUntil(db, username, at) → Promise<void>` (`… WHERE username = ? AND seen_until < ?`). `USER_COLS` enthält `seen_until`.

- [ ] **Step 1: Failing tests** in `tests/worker/news.test.js` (Anna, Ben, Carla; Kategorien `c1` 🍺 Bier, `c2` ☕ Kaffee; `now` steuerbar über `clock`):
  - `first call only starts the clock` — Ben `news` → `{ points: [], more: 0, until: '', rank: null }`; danach `seen_until` von Ben = `now`.
  - `counted points after seen show up` — Ben `news` (Start), `now` vorrücken, Anna → Ben +2 in `c1`, Carla bestätigt; Ben `news` → 1 Punkt `{ from: 'Anna', amount: 2, category.name: 'Bier', category.emoji: '🍺' }`, `rank: { rank: 1, of: 3 }`, `until === countedAt`.
  - `open, rejected and withdrawn points do not show` — je ein Punkt offen, abgelehnt, zurückgezogen → `points` leer.
  - `legacy points without decided_at never show` — Punkt direkt mit `status: ''`, `decided_at: ''` einfügen → leer.
  - `markSeen hides shown points and only moves forward` — nach `markSeen({ until })` → `news` leer; `markSeen({ until: '2000-01-01T00:00:00.000Z' })` ändert nichts (Rückgabe = bisheriger Wert); `markSeen({ until: '2999-01-01T00:00:00.000Z' })` speichert `now`.
  - `point counted while dialog open is kept` — zwei Punkte, `news` (until = neuester), dann dritter Punkt bestätigt, `markSeen({ until })` mit dem alten `until` → nächstes `news` enthält genau den dritten.
  - `more than 20` — 23 sofort zählende Punkte (Kategorie mit 2 Mitgliedern) → `points.length === 20`, `more === 3`.
  - `two categories: no rank` — je ein Punkt in `c1` und `c2` → `rank === null`.
  - `recipient spelling` — Punkt mit `to_user: 'ben'` direkt eingefügt (bestätigt, `decided_at` nach Start) → erscheint bei Ben.
  - `markSeen input` — `{}`, `{ until: 5 }`, 41 Zeichen → `invalid_input`.
- [ ] **Step 2: Run** `node --test tests/worker/news.test.js` — Expected: FAIL (`unknown_action`).
- [ ] **Step 3: Migration** `0005_seen.sql`: `ALTER TABLE users ADD COLUMN seen_until TEXT NOT NULL DEFAULT '';`
- [ ] **Step 4: Implementieren** — db-Funktionen (Empfänger über `lower(trim(to_user)) = name_key`), Aktionen `news` und `markSeen` in `ACTIONS` mit Login; `until` beim Speichern auf `min(until, now)`.
- [ ] **Step 5: Run** `npm test` — Expected: alle grün.
- [ ] **Step 6: Commit** — `Worker: neue Punkte und gesehen-Stand`

### Task 2: App — Glückwunsch-Dialog

**Files:**
- Create: `app/news.js`
- Modify: `app/app.js`, `app/styles.css`, `app/sw.js`
- Test: `tests/news.test.js` (neu), `tests/sw.test.js`

**Interfaces:**
- Consumes: `news`, `markSeen` (Task 1).
- Produces (`app/news.js`):
  - `newsHeadline(points) → { tone: 'plus' | 'minus', title: string, sum: number }`.
  - `newsLine(p) → string` — z. B. `'+2 von Ben · 🍺 Bier'`, `'−1 von Carla · Bier'` (ohne Emoji kein Emoji; Minus mit `−` wie `formatAmount`).
  - `shouldCheck(lastAt: number, now: number) → boolean` — true, wenn `now - lastAt >= 60000` oder `lastAt` 0.
- Produces (`app/app.js`): `showNews(data)` öffnet das Sheet (Task 3 hängt „Teilen“ an).

- [ ] **Step 1: Failing tests** `tests/news.test.js`: Überschriften für `[+2]`, `[-1]`, `[+2,-3]` (→ minus, sum −1), `[+1,-1]` (→ plus, sum 0); `newsLine` mit/ohne Emoji, Plus/Minus; `shouldCheck(0, 5)`, `shouldCheck(1000, 60999) === false`, `shouldCheck(1000, 61000) === true`. `sw.test.js`: `x-punkt-v19`, `news.js`, `shareimage.js` in SHELL.
- [ ] **Step 2: Run** `npm test` — Expected: genau diese Tests FAIL.
- [ ] **Step 3: Implementieren.** `news.js`; in `app.js` `checkNews()` nach den Regeln aus Global Constraints (Zeitpunkt des letzten Checks im Modul, nicht im Storage), aufgerufen nach dem ersten `route()` und bei `visibilitychange`. Sheet: Überschrift, bei `sum` die Summe groß (`+3 Punkte`), bei `rank` `Du bist jetzt auf Platz N von M`, Liste der Zeilen (Grund in `muted`), `und N weitere`, Knöpfe `Ansehen` (`#/k/<categoryId des ersten Punkts>`), `Schließen`. Beim Schließen (egal wie) einmal `markSeen({ until })`; Fehler ignorieren. Konfetti: rein in CSS (ein paar absolut positionierte Emoji-/Farbschnipsel mit `@keyframes`), nur `tone === 'plus' && sum > 0`, aus bei `prefers-reduced-motion`. `shareimage.js` als leere Datei mit Export-Stub anlegen, damit SHELL vollständig ist (Task 3 füllt sie). SW auf v19.
- [ ] **Step 4: Run** `npm test` — Expected: grün.
- [ ] **Step 5: Im Browser prüfen** (Dev-Server): Ben loggt ein (Start), Anna vergibt +2, Carla bestätigt; Ben wechselt Tab weg/zurück nach > 60 s (oder Reload) → Dialog mit Konfetti; Schließen → Reload zeigt nichts; Minuspunkt → `😬 Autsch!` ohne Konfetti; offenes Vergeben-Sheet → kein Dialog darüber.
- [ ] **Step 6: Commit** — `App: Glückwunsch-Dialog`

### Task 3: App — als Bild teilen

**Files:**
- Modify: `app/shareimage.js`, `app/app.js`
- Test: `tests/shareimage.test.js` (neu)

**Interfaces:**
- Consumes: `newsHeadline`, `newsLine` (Task 2); `showNews` (Task 2).
- Produces (`app/shareimage.js`):
  - `cardLines(data, maxLines = 6) → { title: string, sum: string, lines: string[], footer: string }` — `lines` aus `newsLine`, höchstens `maxLines`, Rest als `und N weitere` (inkl. `data.more`); `footer = 'X-Punkt'`; `sum` wie `+3 Punkte` / `−1 Punkt`.
  - `shareMode(nav) → 'share' | 'download'` — `'share'`, wenn `nav.canShare` existiert und `nav.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })` true ist.
  - `shareNews(data) → Promise<void>` — zeichnet 1080×1350 px auf ein Canvas (heller Hintergrund `#f1f1f6`, Karte `#ffffff`, Akzent `#ff8f7e`, Schrift `ui-rounded, system-ui`), `toBlob('image/png')`, dann teilen oder als `x-punkt.png` herunterladen; Abbruch des Teilens durch den Nutzer ist kein Fehler.

- [ ] **Step 1: Failing tests** `tests/shareimage.test.js`: `cardLines` bei 2 Punkten (2 Zeilen, Titel `🎉 Glückwunsch!`, Summe `+3 Punkte`), bei 8 Punkten + `more: 3` (6 Zeilen + `und 5 weitere`), Einzahl `−1 Punkt`; `shareMode({})` → `download`, `shareMode({ canShare: () => true })` → `share`, `shareMode({ canShare: () => false })` → `download`.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL in diesen Tests.
- [ ] **Step 3: Implementieren** und im Sheet aus Task 2 den Knopf `Teilen` ergänzen (mit `busy`).
- [ ] **Step 4: Run** `npm test` — Expected: grün.
- [ ] **Step 5: Im Browser prüfen:** `Teilen` lädt am Desktop `x-punkt.png` herunter; das Bild zeigt Titel, Summe, Zeilen, Absender und ist hell auch im Dunkelmodus.
- [ ] **Step 6: Commit** — `App: Glückwunsch als Bild teilen`
