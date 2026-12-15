# X-Punkt: lokaler Cache + sofortige Punktevergabe

## Warum
Jede Apps-Script-Anfrage dauert 1–3 s. Die App-Hülle ist schon per Service Worker lokal;
gewartet wird auf Daten. Ziel: Bildschirme erscheinen sofort, Punktevergabe fühlt sich sofort an.

## Entscheidungen (mit Nutzer abgestimmt)
- Lesedaten (`listCategories`, `getCategory` je Kategorie, `listUsers`) werden in `localStorage`
  gespeichert (Präfix `xp_c:`), sofort angezeigt und im Hintergrund aktualisiert
  (stale-while-revalidate). Hinweis „aktualisiere …“ während des Ladens, „offline – gespeicherter Stand“
  bzw. Fehlertext, wenn die Aktualisierung scheitert und ein gespeicherter Stand angezeigt wird.
- Ohne gespeicherten Stand: wie bisher „Lade …“ bzw. Fehler.
- Logout (auch erzwungen durch `unauthorized`) und Login löschen alle `xp_c:`-Einträge.
- Punktevergabe optimistisch (Variante A): Dialog schließt sofort, Eintrag erscheint in Verlauf
  (oben, markiert „wird gespeichert …“) und Rangliste. Erfolg → Daten neu laden. Fehler → Eintrag
  verschwindet, Fehlermeldung oben auf der Seite.
- Kategorie anlegen wartet weiterhin auf das Backend (selten).

## Umsetzung
- `app/cache.js` (rein, Storage injiziert): `readCache(storage, key)`, `writeCache(storage, key, value)`,
  `clearCache(storage)`, `loadWithCache({ storage, key, fetcher, onData, onError })`.
- `app/optimistic.js` (rein): `applyPending(data, pending)` → neue Daten mit offenen Einträgen
  in Verlauf (vorne, `pending: true`) und Rangliste (Punkte addiert, Rang/Reihenfolge wie Backend:
  Punkte absteigend, dann Name `localeCompare('de')`, Rang = 1 + Anzahl mit mehr Punkten;
  unbekannte Empfänger ignoriert).
- `api.js` `logout()` ruft `clearCache(localStorage)`; `app.js` nutzt beides.
- Tests: `tests/cache.test.js`, `tests/optimistic.test.js` (node:test, TDD); danach Browser-Check
  am Dev-Server.

## Mein Ermessen
- Kein Ablaufdatum für Cache-Einträge: es wird ohnehin bei jedem Aufruf aktualisiert.
- Offene Vergaben leben nur im Speicher der Seite; schließt man die App vor der Bestätigung,
  entscheidet allein das Backend, ob der Eintrag gespeichert wurde.
