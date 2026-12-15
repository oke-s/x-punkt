# Beweisbilder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Optional Beweisfotos (bis 5 pro Punkt, von jedem Nutzer) privat in Google Drive speichern, in der App anzeigen und auf dem Gerät zwischenspeichern.

**Architecture:** Neues Tabellenblatt `Beweise` + Drive-Ordner; drei neue Backend-Aktionen (`addProof`, `getProof`, `deleteProof`), Drive-Zugriff über injizierte `deps`, Sheet-Teil unter dem Lock, Drive-Teil ohne. Frontend: neues Modul `app/proofs.js` (Bild verkleinern, Cache Storage mit LRU), Kamera-Badge in den Listen, neues Beweis-Sheet, Bildauswahl im Vergeben-Sheet.

**Tech Stack:** Vanilla ES-Module, Google Apps Script (V8, DriveApp, PropertiesService), `node:test` ohne Abhängigkeiten.

**Spec:** `docs/superpowers/specs/2026-12-15-x-punkt-beweisbilder-design.md`

## Global Constraints

- Max. **5** Bilder pro Punkt; Fehlercode `too_many_proofs`.
- Base64 max. **700.000** Zeichen; Fehlercode `too_large`.
- Nur JPEG: Base64 muss mit `/9j/` beginnen und nur `[A-Za-z0-9+/]` mit max. zwei `=` am Ende enthalten; sonst `invalid_input`.
- `addProof` an Punkte mit Status `abgelehnt` oder `zurückgezogen` → `not_found`.
- Löschen nur durch `uploaded_by` (Vergleich mit `normName`), sonst `not_allowed`.
- Drive-Schreiben/Löschen nie unter `deps.withLock`; Sheet-Zugriffe von `addProof`/`deleteProof` immer darunter.
- `file_id` verlässt das Backend nie.
- Cache Storage Name `x-punkt-proofs`, max. **100** Bilder, LRU-Index in localStorage unter `xp_proofs_lru` (nicht `xp_c:`).
- Bildvorbereitung: längste Seite **1280 px**, JPEG-Qualität **0.8**, bei > 700.000 Zeichen Qualität in Schritten von 0.1 bis min. 0.4 senken.
- Meldungen (exakt): `too_large`: „Das Bild ist zu groß.“ · `too_many_proofs`: „Mehr als 5 Bilder pro Punkt gehen nicht.“ · nicht lesbar: „Dieses Bild kann nicht gelesen werden.“ · Upload-Fehler nach Vergabe: „Bild konnte nicht hochgeladen werden – du kannst es nachreichen.“ · offline: „Offline – Bild nicht verfügbar.“ · leer: „Noch kein Beweisbild.“
- Bestehende Sheet-Daten bleiben unberührt; Backend-Dateien bleiben dual-use.
- Service-Worker-`CACHE` auf `x-punkt-v9`; `activate` löscht `x-punkt-proofs` nicht.

## Review Focus

1. Zwei Nutzer laden gleichzeitig das 5. und 6. Bild hoch → genau 5 bleiben, die überzählige Drive-Datei landet im Papierkorb (Test in Task 2).
2. Bild, das der Browser nicht dekodieren kann (z. B. HEIC auf Android) → Meldung „Dieses Bild kann nicht gelesen werden.“, kein Upload, Punkt wird trotzdem vergeben (Task 5, Browser-Check).
3. Abmelden/Anmelden leert den Bildspeicher, damit auf geteilten Geräten nichts bleibt (Test in Task 4).
4. Deploy (neue SW-Version) lässt `x-punkt-proofs` stehen (Test in Task 4).
5. Upload-Fehler oder offline nach einer Vergabe → Punkt bleibt, Warn-Toast, Nachreichen möglich (Task 5, Browser-Check mit gestopptem Dev-Server).

---

### Task 1: Speicher-Schicht für Beweise

**Files:**
- Modify: `backend/sheetStore.js`, `backend/memoryStore.js`, `tests/fakeSpreadsheet.js`
- Test: `tests/sheetStore.test.js`

**Interfaces:**
- Produces (beide Stores): `getProofs() → [{id, point_id, file_id, uploaded_by, created_at}]`, `addProof(p)`, `deleteProof(id)`; `SHEET_COLUMNS.Beweise = ['id','point_id','file_id','uploaded_by','created_at']`.

- [ ] **Step 1: Failing tests** in `tests/sheetStore.test.js`:
  - `addProof appends a Beweise row in header order and getProofs reads it back`
  - `deleteProof removes only the matching row` (zwei Zeilen, eine löschen, die andere bleibt; unbekannte ID ändert nichts)
  - `memoryStore proofs: add, list, delete` (in derselben Datei oder `tests/proofs.test.js`)
- [ ] **Step 2:** `npm test` → Expected: die neuen Tests FAIL (`getProofs is not a function`).
- [ ] **Step 3:** `SHEET_COLUMNS.Beweise` ergänzen; in `createSheetStore` `remove(name, keyField, keyValue)` mit `sheet.deleteRow(r + 1)`; Fake-Sheet um `deleteRow(n)` (entfernt `rows[n-1]`) erweitern; Memory-Store analog.
- [ ] **Step 4:** `npm test` → Expected: alles PASS.
- [ ] **Step 5: Commit** `Speicher: Tabellenblatt Beweise`

### Task 2: Backend-Aktionen

**Files:**
- Modify: `backend/logic.js`, `tests/helpers.js`, `dev/server.js`, `tests/approval.test.js`
- Create: `tests/proofs.test.js`

**Interfaces:**
- Consumes: Store-Methoden aus Task 1.
- Produces:
  - `deps.saveFile(name, base64) → fileId`, `deps.readFile(fileId) → base64`, `deps.trashFile(fileId)`.
  - Aktionen: `addProof {pointId, data} → {id, uploaded_by, created_at}`; `getProof {id} → {id, mime:'image/jpeg', data}`; `deleteProof {id} → {id}`.
  - `getCategory`: `history[i]` bekommt `id` und `proofs`, `open[i]` bekommt `proofs`; `proofs = [{id, uploaded_by, created_at}]`, älteste zuerst.

- [ ] **Step 1:** `makeDeps` in `tests/helpers.js` um In-Memory-Dateien erweitern (`files` Map; `saveFile` liefert `file-<n>`, `trashFile` markiert `trashed`), Map über `deps.files` zugänglich.
- [ ] **Step 2: Failing tests** in `tests/proofs.test.js` (Setup wie `approval.test.js`; `JPEG = '/9j/' + 'A'.repeat(20)`):
  - `addProof stores the file and lists the proof on the point for everyone` (Unbeteiligte Carla lädt hoch; `getCategory` bei Anna zeigt `open[0].proofs = [{id, uploaded_by:'Carla', created_at}]`, ohne `file_id`)
  - `addProof rejects bad input`: leer/kein `/9j/`/ungültige Zeichen → `invalid_input`; 700.001 Zeichen → `too_large`; unbekannter Punkt → `not_found`; abgelehnter und zurückgezogener Punkt → `not_found`; keine Datei gespeichert.
  - `addProof allows a 5th but not a 6th proof` → `too_many_proofs`.
  - `addProof re-checks the limit under the lock and trashes the extra file` (`withLock` so überschreiben, dass vor dem ersten Lock-Aufruf ein fremder Beweis direkt per `store.addProof` eingefügt wird, sodass 5 erreicht sind → `too_many_proofs`, `deps.files` zeigt die neue Datei als `trashed`).
  - `addProof does not write the file while holding the lock` (`withLock` setzt ein Flag; `saveFile` prüft, dass es nicht gesetzt ist).
  - `getProof returns the image data`; unbekannte ID → `not_found`.
  - `deleteProof: only the uploader (case-insensitive), file goes to trash` → Fremder: `not_allowed`; Uploader: ok, Beweis weg aus `getCategory`, Datei `trashed`; unbekannt → `not_found`.
  - `history entries carry point id and proofs` (bestätigter Punkt mit Beweis).
- [ ] **Step 3:** Expected Exact-Match-Tests in `tests/approval.test.js` um `proofs: []` (und bei `history` um `id`) ergänzen. `npm test` → Expected: neue Tests FAIL, sonst nichts Unerwartetes.
- [ ] **Step 4:** In `logic.js` implementieren. ACTIONS-Einträge: `addProof: [actionAddProof, true, false]`, `getProof: [actionGetProof, true, false]`, `deleteProof: [actionDeleteProof, true, false]` – die Handler rufen `deps.withLock` selbst nur um den Sheet-Teil. `addProof`: validieren → Punkt prüfen → Zählung (Vorprüfung) → `saveFile('<pointId>_<proofId>.jpg', data)` → unter Lock erneut zählen, bei Limit `trashFile` + `too_many_proofs`, sonst `store.addProof`. `deleteProof`: unter Lock Zeile prüfen und löschen, danach `trashFile`.
- [ ] **Step 5:** `dev/server.js`: In-Memory-`saveFile/readFile/trashFile` in `deps`.
- [ ] **Step 6:** `npm test` → Expected: alles PASS.
- [ ] **Step 7: Commit** `Backend: Beweisbilder hinzufügen, abrufen, löschen`

### Task 3: Apps Script – Drive und Einrichtung

**Files:**
- Modify: `backend/Code.js`, `tests/code.test.js`

**Interfaces:**
- Consumes: `deps`-Signaturen aus Task 2.
- Produces: `appsScriptDeps().saveFile/readFile/trashFile` über DriveApp; `setupSheets()` legt Ordner „X-Punkt Beweise“ an und setzt Script-Property `PROOF_FOLDER_ID`, nur wenn noch keiner existiert.

- [ ] **Step 1: Failing tests** in `tests/code.test.js` (Fakes für `DriveApp`, `PropertiesService`, `Utilities.newBlob/base64Decode/base64Encode` in `loadAppsScript` ergänzen):
  - `setupSheets creates the proof folder once and stores its id` (zweiter Aufruf legt keinen zweiten Ordner an; `Beweise`-Blatt mit Kopfzeile vorhanden)
  - `appsScriptDeps saveFile/readFile/trashFile use the proof folder` (Name, MIME `image/jpeg`, Roundtrip der Base64-Daten, `setTrashed(true)`)
- [ ] **Step 2:** `npm test` → Expected: FAIL.
- [ ] **Step 3:** Implementieren. Scope: DriveApp ohne eigenes Manifest (Apps Script erkennt den Scope automatisch); Ruling: kein `drive.file`-Manifest, da das Projekt kein `appsscript.json` im Repo führt.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `Apps Script: Beweisbilder in Drive`

### Task 4: Frontend-Bausteine

**Files:**
- Create: `app/proofs.js`, `tests/proofs-cache.test.js`
- Modify: `app/format.js`, `app/optimistic.js`, `app/api.js`, `app/sw.js`, `tests/format.test.js`, `tests/optimistic.test.js`, `tests/sw.test.js`

**Interfaces:**
- Produces (`app/proofs.js`):
  - `createProofCache({ caches, storage, max = 100 }) → { get(id) → Promise<Blob|undefined>, put(id, base64) → Promise, clear() → Promise }`
  - `clearProofCache({ caches, storage })` (für `api.js`)
  - `prepareImage(file) → Promise<string>` (Base64 ohne Präfix; wirft `Error('unreadable')`)
  - `PROOF_CACHE = 'x-punkt-proofs'`
- `applyPending`-Einträge und `openFromPoint` bekommen `proofs: []`.

- [ ] **Step 1: Failing tests:**
  - `tests/proofs-cache.test.js` (Fake-`caches` mit Map, Node-`Response`/`Blob`): `put then get returns a jpeg blob`; `get of unknown id is undefined`; `evicts the least recently viewed beyond max` (max 2: put a, put b, get a, put c → b weg, a und c da); `clear removes cache and index`; `clearProofCache works without caches (e.g. old browser)`.
  - `tests/format.test.js`: Meldungen `too_large`, `too_many_proofs`.
  - `tests/optimistic.test.js`: `proofs: []` in beiden Funktionen.
  - `tests/sw.test.js`: `activate keeps x-punkt-proofs and the current shell cache, deletes others`.
- [ ] **Step 2:** `npm test` → Expected: neue Tests FAIL.
- [ ] **Step 3:** Implementieren. `prepareImage` per `createImageBitmap` + Canvas (Browser-only, kein Node-Test). `api.js`: `logout()` und `login()` rufen zusätzlich `clearProofCache({ caches: globalThis.caches, storage: localStorage })` (Fehler schlucken). `sw.js`: `activate` behält `CACHE` und `x-punkt-proofs`; `CACHE = 'x-punkt-v9'`; `proofs.js` in `SHELL`.
- [ ] **Step 4:** `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `App: Bildspeicher, Bildvorbereitung, Meldungen`

### Task 5: Oberfläche

**Files:**
- Modify: `app/app.js`, `app/styles.css`

**Interfaces:**
- Consumes: Aktionen aus Task 2, `app/proofs.js` aus Task 4.

- [ ] **Step 1: Vergeben-Sheet:** Zeile „📷 Beweisbild hinzufügen“ (`<input type="file" accept="image/*" multiple>` versteckt hinter Button), Vorschau-Kacheln mit ✕, max. 5. `prepareImage` läuft bei Auswahl; Fehler → Meldung im Sheet, Bild wird nicht übernommen. `savePoints(categoryId, entry, images)`: nach erfolgreichem `addPoints` die Bilder nacheinander per `addProof`, Toast „Bild wird hochgeladen …“, jedes hochgeladene Bild sofort `proofCache.put`; Fehler → Warn-Toast (Text siehe Global Constraints); danach Kategorie neu laden.
- [ ] **Step 2: Listen:** `historyItem`/`openItem` zeigen bei `proofs.length` „📷 N“; Einträge mit `id` (nicht `saving`) bekommen `data-proofs="<id>"` und öffnen per Klick das Beweis-Sheet (Klicks auf Buttons in `.open-actions` ausgenommen).
- [ ] **Step 3: Beweis-Sheet** `openProofSheet(entry, categoryId)`: Kopf (Von → An, Betrag, Grund); horizontaler Scroll-Snap-Streifen mit einem Bild pro Seite, Skeleton bis geladen (`proofCache.get` → sonst `getProof` + `put`), Zeile „von <Name> · <Datum>“, bei eigenen „Löschen“ mit `confirm`; Offline/Fehler → „Offline – Bild nicht verfügbar.“; leer → „Noch kein Beweisbild.“; „＋ Bild hinzufügen“ (ausgeblendet bei 5). Nach Hinzufügen/Löschen: Sheet aktualisieren und `renderCategory(categoryId)`.
- [ ] **Step 4:** `npm test` → Expected: PASS (keine Regression).
- [ ] **Step 5: Browser-Check** (`node dev/server.js`, 375×812, Anna/Ben/Carla, Passwort aus dem Dev-Seed): Vergabe mit Bild → Badge „📷 1“ bei Carla; Bild öffnet; zweites Öffnen ohne Netzwerkaufruf `getProof`; Carla lädt nach, Anna kann Carlas Bild nicht löschen, Carla schon; 6. Bild nicht möglich; Abmelden leert `x-punkt-proofs`; nicht lesbare Datei (z. B. `.txt` umbenannt) → Meldung; mit `DELAY=3000` Vergabe mit Bild absenden und den Dev-Server stoppen, nachdem „Bild wird hochgeladen …“ erscheint → Warn-Toast erscheint (das Verkabeln von `clearProofCache` in `api.js` wird hier ebenfalls im Browser geprüft).
- [ ] **Step 6: Commit** `App: Beweisbilder anhängen, ansehen, löschen`

### Task 6: README

**Files:**
- Modify: `README.md`

- [ ] **Step 1:** Abschnitt „Update: Beweisbilder“: `logic.js`, `sheetStore.js`, `Code.js` ersetzen → `setupSheets()` ausführen (legt `Beweise` und Ordner „X-Punkt Beweise“ an, Google fragt einmal nach Drive-Zugriff) → „Bereitstellen → Bereitstellungen verwalten → neue Version“. Regeln (max. 5, jeder darf, nur eigene löschen, Papierkorb 30 Tage) in die Regelliste.
- [ ] **Step 2:** `npm test` → Expected: PASS.
- [ ] **Step 3: Commit** `README: Beweisbilder`
