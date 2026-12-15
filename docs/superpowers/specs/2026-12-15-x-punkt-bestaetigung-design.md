# X-Punkt: Bestätigung durch Unbeteiligte

## Entscheidungen (mit Nutzer abgestimmt)
- Neue Vergaben sind **offen**, bis eine unbeteiligte Person (weder Vergebende:r noch Empfänger:in)
  bestätigt oder ablehnt. Erste Entscheidung gilt.
- Offene Punkte zählen nicht in Rangliste/Verlauf; sie stehen oben unter „Wartet auf Bestätigung“.
- Abgelehnte/zurückgezogene bleiben im Sheet, werden nicht angezeigt.
- Vergebende:r kann offene Vergaben zurückziehen.
- Punkte an sich selbst: Backend lehnt ab (`self_points`), Dialog bietet einen selbst nicht an.
- Startseite: Abzeichen „N offen“ pro Kategorie für Einträge, die ich bestätigen darf.
- Bestandsdaten: leerer Status = bestätigt; zählen weiter (auch alte Selbstvergaben).

## Umsetzung
- Blatt `Punkte` bekommt Spalten `status` (`offen|bestätigt|abgelehnt|zurückgezogen`, leer = bestätigt),
  `decided_by`, `decided_at`. `setupSheets()` ergänzt fehlende Spalten, ohne Daten anzufassen.
  Fehlt eine Spalte, wirft der Store einen klaren Fehler (sonst würden offene Punkte als bestätigt gelten).
- Store: `updatePoint(id, fields)`.
- Aktionen: `addPoints` (→ offen), `decidePoint {id, decision: approve|reject}`, `withdrawPoint {id}`.
  Fehler: `self_points`, `not_allowed`, `already_decided`, `not_found`.
- `getCategory` liefert zusätzlich `open: [{id, from, to, amount, reason, created_at, canDecide, canWithdraw}]`,
  Verlauf mit `approved_by`. `listCategories` liefert `openForMe`.
- Frontend: optimistische Vergabe landet in „Wartet auf Bestätigung“ (nicht mehr in der Rangliste).
  Bestätigen/Ablehnen/Zurückziehen warten auf das Backend (Button zeigt „…“).

## Mein Ermessen
- Mit nur zwei Nutzer:innen kann niemand bestätigen – bei euch (drei+) kein Thema.
