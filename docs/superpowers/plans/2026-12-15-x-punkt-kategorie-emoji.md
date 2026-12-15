# Kategorie-Emoji Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Kategorien bekommen beim Erstellen optional ein Emoji (keine Tiere), das statt der Buchstaben-Kachel angezeigt wird.

**Architecture:** Neue Spalte `emoji` in `Kategorien`; `logic.js` prüft das Emoji (genau ein Emoji, kein Tier) und liefert es in `listCategories`/`createCategory`/`getCategory`. Frontend: Emoji-Raster als Datenmodul `app/emojis.js`, Feld „anderes Emoji“, Kachel-Helfer in `format.js`.

**Tech Stack:** Vanilla ES-Module, Google Apps Script (V8, Unicode-Property-Escapes), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-15-x-punkt-kategorie-emoji-design.md`

## Global Constraints

- Emoji optional; leer/fehlend → `''` gespeichert → Buchstaben-Kachel.
- Gültig = genau ein Emoji nach diesem Muster (nach `trim`, max. 32 UTF-16-Einheiten):
  `/^(?:\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}[︎️]?\p{Emoji_Modifier}?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:‍\p{Extended_Pictographic}[︎️]?\p{Emoji_Modifier}?)*)$/u`
- Tier = enthält einen dieser Codepoints (Bereiche inklusive): `1F400–1F43F`, `1F54A`, `1F577–1F578`, `1F638–1F640`, `1F648–1F64A`, `1F980–1F9AE`, `1FAB0–1FAB3`, `1FAB6`, `1FABC–1FABD`, `1FABF`, `1FACE–1FACF`.
- Fehlercode `invalid_emoji`, Meldung exakt: „Bitte genau ein Emoji wählen – Tiere sind schon für Personen vergeben.“
- Vorschläge: Bier 🍺, Pünktlichkeit ⏰, Sport ⚽, Kochen 🍳, Ausreden 🤷.
- Keine Änderung des Emojis nach dem Erstellen.
- Service Worker `CACHE` → `x-punkt-v11`, `emojis.js` in `SHELL`.

## Review Focus

1. Zusammengesetzte Emojis (🏳️‍🌈, 👨🏽‍🍳, 🇩🇪, 1️⃣, ❤️‍🔥) werden angenommen (Test Task 1).
2. Tier in einer Kombination (🐻‍❄️, 🐈‍⬛, 🐦‍🔥) und Katzen-Smileys/Affen werden abgelehnt (Test Task 1).
3. Emoji + Text („🍺 Bier“) oder zwei Emojis werden abgelehnt (Test Task 1).
4. Bestehende Kategorien ohne `emoji` zeigen weiter den Buchstaben (Test Task 2 für `categoryTile`).
5. Jedes Emoji im Raster besteht die Backend-Prüfung (Test Task 2).

---

### Task 1: Backend

**Files:** Modify `backend/logic.js`, `backend/sheetStore.js`, `backend/memoryStore.js`, `tests/categories.test.js`, `tests/sheetStore.test.js`, `tests/code.test.js`

**Interfaces:**
- Produces: `cleanEmoji(raw) → string | null` (`''` für leer, `null` für ungültig) – in `module.exports` von `logic.js` für Tests; `SHEET_COLUMNS.Kategorien = ['id','name','created_by','created_at','emoji']`; Kategorie-Objekte in `listCategories`, `createCategory`, `getCategory.category` tragen `emoji`.

- [ ] **Step 1: Failing tests** in `tests/categories.test.js`:
  - `create with emoji stores and lists it` (`{name:'Bier', emoji:' 🍺 '}` → `emoji:'🍺'` in Antwort, Liste, `getCategory.category`)
  - `create without emoji gives empty emoji`
  - `accepts composed emojis`: 🏳️‍🌈, 👨🏽‍🍳, 🇩🇪, 1️⃣, ❤️‍🔥, 🏴󠁧󠁢󠁳󠁣󠁴󠁿
  - `rejects animals, also inside sequences`: 🐶, 🐉, 🦄, 🪿, 😺, 🙈, 🐻‍❄️, 🐈‍⬛, 🐦‍🔥, 🕊️ → `invalid_emoji`, keine Kategorie angelegt
  - `rejects text and multiple emojis`: `a`, `🍺 Bier`, `🍺🍕`, `1`, `x`.repeat(5) → `invalid_emoji`
  - bestehende `deepEqual` der Liste um `emoji: ''` ergänzen; Kopfzeilen in `sheetStore.test.js`/`code.test.js` um `emoji` ergänzen.
- [ ] **Step 2:** `npm test` → Expected: neue Tests FAIL.
- [ ] **Step 3:** Implementieren (Regex + Tier-Bereiche aus Global Constraints; Iteration über Codepoints mit `for…of`). Memory-Store: Kategorien defaulten auf `emoji: ''`.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Backend: Emoji für Kategorien`

### Task 2: Frontend

**Files:** Create `app/emojis.js`, `tests/emojis.test.js`; Modify `app/format.js`, `app/app.js`, `app/styles.css`, `app/sw.js`, `tests/format.test.js`, `README.md`

**Interfaces:**
- Consumes: `emoji` aus Task 1, `cleanEmoji` (nur im Test).
- Produces: `EMOJI_GROUPS: [{ label, emojis: string[] }]` (5 Gruppen: Essen & Trinken, Sport & Spiel, Alltag & Dinge, Gesichter, Symbole; zusammen 90–110 Emojis); `categoryTile(c) → string` (Emoji oder `initial(c.name)`); `lastEmoji(text) → string` (letztes Graphem per `Intl.Segmenter`, sonst `''`).

- [ ] **Step 1: Failing tests:**
  - `tests/emojis.test.js`: `every grid emoji passes the backend check` (für jedes Emoji `cleanEmoji(e) === e`), `groups have 90–110 emojis without duplicates`.
  - `tests/format.test.js`: `categoryTile uses emoji, falls back to initial` (`{name:'bier', emoji:''}` → `B`; ohne Feld → `B`; `{emoji:'🍺'}` → `🍺`); `lastEmoji takes the last grapheme` (`'🍺🍕'` → `🍕`, `'👨🏽‍🍳'` → `👨🏽‍🍳`, `''` → `''`); `errorMessage('invalid_emoji')`.
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren:
  - Erstellen-Sheet: Vorschau-Kachel zeigt gewähltes Emoji, sonst Buchstaben/`?`; Raster mit Gruppen-Überschriften (antippen wählt, nochmal antippen hebt auf); Feld „anderes Emoji“ (`lastEmoji` des Inhalts wird gewählt); Vorschlags-Chips zeigen und setzen ihr Emoji; `createCategory` sendet `emoji`.
  - Startseite und Kategorie-Hero nutzen `categoryTile`.
  - `sw.js`: `x-punkt-v11`, `emojis.js` in `SHELL`.
  - README: Update-Abschnitt (3 Dateien ersetzen, `setupSheets()`, neue Version) und Admin-Zeile „Emoji einer Kategorie setzen/ändern: Spalte `emoji` in **Kategorien**“.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Browser-Check** (`node dev/server.js`, 375×812): Kategorie mit Raster-Emoji, mit Chip („Bier“ → 🍺), mit freiem Feld (z. B. 🏳️‍🌈) anlegen → Emoji auf Startseite und Kategorieseite; ohne Emoji → Buchstabe; Tier ins freie Feld → Meldung aus Global Constraints, Sheet bleibt offen.
- [ ] **Step 6: Commit** `App: Emoji für Kategorien auswählen und anzeigen`
