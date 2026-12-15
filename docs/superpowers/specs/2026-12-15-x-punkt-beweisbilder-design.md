# X-Punkt – Beweisbilder

## Absicht

Zu einem vergebenen Punkt kann man optional Beweisfotos anhängen. Vor allem die Bestätigenden sollen sehen können, ob die Vergabe stimmt; im Verlauf bleiben die Bilder als Erinnerung abrufbar. Die Bilder sind privat: nur eingeloggte Nutzer der App sehen sie.

## Ziele

- Bilder beim Vergeben anhängen oder jederzeit nachreichen (offene und bestätigte Punkte).
- Jeder eingeloggte Nutzer darf Bilder hinzufügen, auch Unbeteiligte.
- Mehrere Bilder pro Punkt, höchstens **5**. Jedes Bild zeigt, wer es hochgeladen hat.
- Löschen darf jeder nur seine eigenen Bilder.
- Einmal angesehene Bilder sind auf dem Gerät zwischengespeichert; erneutes Ansehen geht sofort.

## Nicht-Ziele

- Keine Videos, keine anderen Dateitypen.
- Keine Vorschaubilder in den Listen (Bilder laden erst beim Antippen).
- Kein Einfluss auf Punkte, Ranking oder Bestätigungsregeln. Ein Bild ist kein Pflichtfeld für die Bestätigung.
- Keine Moderation/Admin-Löschung in der App (der Admin kann im Drive-Ordner/Sheet von Hand eingreifen).

## Anti-Ziele

- Bilder sind **nicht** per Link öffentlich abrufbar (keine Drive-Freigabe „jeder mit Link“).
- Ein fehlgeschlagener Bild-Upload darf **nie** den Punkt kosten.
- Ein langsamer Upload darf andere Anfragen nicht blockieren (nicht unter dem Script-Lock nach Drive schreiben).

## Vorgaben

- Backend bleibt Google Sheet + Apps Script (Web-App „Ausführen als: Ich“). Bilder liegen in **Google Drive** desselben Kontos, in einem eigenen privaten Ordner.
- Transport über die bestehende JSON-POST-Schnittstelle (`text/plain`, `{action, token, …}`), Bild als Base64.
- Bestehende Daten bleiben unberührt; `setupSheets()` ergänzt Neues nur.
- Backend-Dateien bleiben dual-use (Apps Script global + Node `module.exports`), Tests mit `node:test`, ohne Abhängigkeiten.

## Ansätze

1. **Über das Apps Script, eigene Aktionen (gewählt).** Upload als eigener Aufruf `addProof` nach dem Punkt; Anzeige per `getProof`, Löschen per `deleteProof`. Nutzt Login und Schnittstelle, die es schon gibt; Nachreichen und Vergeben teilen denselben Weg.
2. Direkt vom Handy nach Drive (Google-API): jeder bräuchte ein eigenes Google-Login mit Zugriff auf den Ordner – passt nicht zum eigenen Login der App. Verworfen.
3. Bild im selben Aufruf wie `addPoints`: macht das Vergeben langsam, Nachreichen bräuchte trotzdem einen zweiten Weg. Verworfen.
4. (Speicherort) Base64 direkt in eine Sheet-Zelle: max. 50.000 Zeichen ≈ 35 KB Bild – zu klein. Externer Dienst (Cloudinary, Firebase): neues Konto, mehr Aufwand. Beides verworfen.

## Datenmodell

Neues Tabellenblatt **`Beweise`** mit Spalten:
`id, point_id, file_id, uploaded_by, created_at`

- `id`: UUID des Beweises (das, was die App kennt).
- `file_id`: Drive-Datei-ID (verlässt das Backend nicht).
- Gelöschte Beweise: Zeile wird entfernt, Datei in den Drive-Papierkorb verschoben (30 Tage wiederherstellbar).

`Punkte` bleibt unverändert.

Drive-Ordner „X-Punkt Beweise“: `setupSheets()` legt ihn an, falls es keinen gibt, und merkt sich die Ordner-ID in den Script-Properties (`PROOF_FOLDER_ID`). Dateiname: `<point_id>_<proof_id>.jpg`.

## Schnittstelle

Alle Aktionen brauchen ein gültiges Token.

- **`addProof {pointId, data}`** – `data` = Base64 eines JPEG (ohne `data:`-Präfix).
  - Fehler: `invalid_input` (leer, kein gültiges Base64, kein JPEG), `too_large` (> 700.000 Zeichen Base64 ≈ 500 KB), `not_found` (Punkt unbekannt **oder** abgelehnt/zurückgezogen – solche Punkte zeigt die App nicht, Bilder daran wären unsichtbar; *Entscheidung des Designers*), `too_many_proofs` (schon 5).
  - Ablauf: Prüfungen → Datei in Drive schreiben (ohne Lock) → unter Lock erneut zählen und Zeile anhängen. Ist unter Lock das Limit inzwischen erreicht: Datei wieder in den Papierkorb, `too_many_proofs`.
  - Antwort: `{id, uploaded_by, created_at}`.
- **`getProof {id}`** – Antwort `{id, mime:'image/jpeg', data}` (Base64). `not_found`, wenn unbekannt.
- **`deleteProof {id}`** – nur `uploaded_by` = ich (Groß/Klein egal), sonst `not_allowed`; `not_found`, wenn unbekannt. Zeile löschen (unter Lock), Datei in den Papierkorb.
- **`getCategory`** – jeder Eintrag in `history` und `open` bekommt zusätzlich `id` (Punkt-ID; bei `history` neu) und `proofs: [{id, uploaded_by, created_at}]`, älteste zuerst.

Drive-Zugriff läuft über neue `deps`-Funktionen (`saveFile(name, base64) → fileId`, `readFile(fileId) → base64`, `trashFile(fileId)`), damit `logic.js` in Node mit Fakes testbar bleibt. `addProof` und `deleteProof` laufen **nicht** komplett unter dem globalen Lock; sie nehmen den Lock nur für den Sheet-Teil.

Neue Fehlermeldungen in der App:
- `too_large`: „Das Bild ist zu groß.“
- `too_many_proofs`: „Mehr als 5 Bilder pro Punkt gehen nicht.“

## App

**Bild vorbereiten (Gerät):** Datei per `<input type="file" accept="image/*">` (auf dem Handy: Kamera oder Galerie). Auf längste Seite 1280 px verkleinern, als JPEG Qualität 0.8 neu kodieren; ist das Ergebnis noch zu groß, Qualität schrittweise senken. Bild, das sich nicht dekodieren lässt → Meldung „Dieses Bild kann nicht gelesen werden.“

**Vergeben-Sheet:** neue optionale Zeile „📷 Beweisbild hinzufügen“ (mehrere wählbar, bis 5, kleine Vorschau-Kacheln mit ✕ zum Entfernen vor dem Senden). Nach erfolgreichem `addPoints` werden die Bilder nacheinander mit `addProof` hochgeladen; Toast „Bild wird hochgeladen …“. Schlägt ein Upload fehl: Warn-Toast „Bild konnte nicht hochgeladen werden – du kannst es nachreichen.“; der Punkt bleibt.

**Listen:** Einträge in „Wartet auf Bestätigung“ und „Verlauf“ zeigen bei vorhandenen Bildern „📷 N“. Jeder Eintrag (außer „wird gesendet …“) ist antippbar und öffnet das **Beweis-Sheet**.

**Beweis-Sheet:** Kopf mit „Von → An, Betrag, Grund“. Darunter die Bilder zum Durchwischen (eins nach dem anderen, Skeleton während des Ladens), je mit „von <Name> · <Datum>“; bei eigenen Bildern „Löschen“ (mit Rückfrage). Unten „＋ Bild hinzufügen“, ausgeblendet bei 5 Bildern. Ohne Bilder: „Noch kein Beweisbild.“ + Button. Nach Hinzufügen/Löschen wird die Kategorie neu geladen.

**Zwischenspeicher:** Cache Storage `x-punkt-proofs`, Schlüssel = Beweis-ID. Beweisbilder ändern sich nie, also kein Ablaufdatum. Höchstens **100** Bilder; darüber fliegt das am längsten nicht angesehene raus (Zugriffsreihenfolge im localStorage unter einem eigenen Schlüssel, nicht `xp_c:`). Selbst hochgeladene Bilder kommen direkt in den Speicher. Beim Ab- und Anmelden wird der Bildspeicher gelöscht. Ohne Netz: Bilder aus dem Speicher werden gezeigt, andere zeigen „Offline – Bild nicht verfügbar.“

Der Service Worker cached die Bilder **nicht** selbst. Sein `activate`-Handler löscht heute jeden Cache außer dem aktuellen `x-punkt-vN`; er muss `x-punkt-proofs` künftig stehen lassen, sonst wäre der Bildspeicher nach jedem Deploy leer. Versionsnummer hochzählen.

## Einrichtung (README)

Neuer Abschnitt „Update: Beweisbilder“: Backend-Dateien ersetzen, `setupSheets()` einmal ausführen (legt `Beweise` und den Drive-Ordner an, fragt einmal nach Drive-Berechtigung), neue Version der Web-App bereitstellen.

## Dem Builder überlassen

- Genaue Gestaltung von Beweis-Sheet, Vorschau-Kacheln und Wisch-Ansicht (im bestehenden Stil).
- Wie das Herunterskalieren im Browser umgesetzt wird (Canvas/`createImageBitmap`).
- Ob die Drive-Berechtigung auf `drive.file` eingeschränkt werden kann (bevorzugt) oder volles `drive` braucht.
- Aufteilung in Dateien (z. B. `app/proofs.js` für Bildvorbereitung und Zwischenspeicher).
