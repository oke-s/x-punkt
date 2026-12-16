# X-Punkt: Mitglieder pro Kategorie — Design

## Absicht

Bisher gehört jeder Nutzer automatisch zu jeder Kategorie. Künftig hat jede Kategorie eine eigene
Mitgliederliste. So können verschiedene Freundeskreise eigene Kategorien führen, ohne dass alle
Nutzer überall als Empfänger und in der Rangliste auftauchen. Sichtbar bleibt trotzdem alles für alle.

## Ziele

- Jede Kategorie hat Mitglieder. Wer eine Kategorie erstellt, wählt beim Erstellen Mitglieder aus
  und ist selbst automatisch Mitglied.
- Jedes Mitglied kann später weitere Personen zur Kategorie hinzufügen. Wer hinzugefügt wird, ist
  sofort Mitglied, ohne Einladung oder Annahme.
- Der Admin sieht und ändert in der Verwaltung die Mitglieder jeder Kategorie (hinzufügen und entfernen).
- Beim Punkt vergeben stehen nur aktuelle Mitglieder der Kategorie als Empfänger zur Auswahl.

## Regeln

| Wer | darf |
|-----|------|
| Alle eingeloggten Nutzer | alle Kategorien sehen (Liste, Rangliste, Verlauf, offene Vergaben, Beweisbilder) und reagieren (😂 🔥 👎) |
| Nur Mitglieder | Punkte vergeben (an andere Mitglieder), offene Vergaben bestätigen/ablehnen, weitere Personen hinzufügen |
| Nur Admin (Verwaltung) | Mitglieder entfernen; außerdem Mitglieder hinzufügen; offene Vergaben jeder Kategorie entscheiden (gibt es heute schon über „Status setzen“) |

- **Empfänger** eines Punkts muss beim Vergeben Mitglied sein; der Geber auch. Der Server prüft beides
  (`not_member` als Fehlercode), nicht nur die App, damit auch alte App-Versionen nichts durchschleusen.
- **Bestätigen/Ablehnen:** wie heute nur Unbeteiligte, zusätzlich nur Mitglieder.
- **Ohne Bestätigung:** Gibt es beim Vergeben kein Mitglied außer Geber und Empfänger (Kategorie mit
  genau zwei Mitgliedern), wird der Punkt sofort als bestätigt gespeichert. Kommt später ein drittes
  Mitglied hinzu, brauchen neue Vergaben wieder eine Bestätigung; schon gezählte bleiben gezählt.
  *(Entscheidung von Claude, aus der Vorgabe „2 Mitglieder → keine Bestätigung“ abgeleitet.)*
- **Zurückziehen** eigener offener Vergaben bleibt wie heute, auch für Nicht-mehr-Mitglieder.
  *(Entscheidung von Claude.)*
- **Rangliste** zeigt nur aktuelle Mitglieder (auch mit 0 Punkten). Wer entfernt wird, fällt aus der
  Rangliste; seine Vergaben bleiben im Verlauf und in den offenen Vergaben unverändert stehen.
- **Entfernen** und dadurch nur noch zwei Mitglieder: Noch offene Vergaben bleiben offen; der Admin
  entscheidet sie in der Verwaltung. *(Entscheidung von Claude.)*
- **„x offen“-Schild** auf der Startseite zählt nur in Kategorien, in denen man Mitglied ist (dort, wo
  man auch bestätigen darf).
- **Neue Personen**, die der Admin anlegt, sind in keiner Kategorie, bis sie jemand hinzufügt.
- Wer eine Kategorie erstellt, ist immer Mitglied; es gibt keine Kategorie ohne Mitglieder beim Erstellen.
  Entfernen durch den Admin darf eine Kategorie aber leeren.
- Selbst austreten können Mitglieder nicht; das macht der Admin. *(Nicht gewünscht, YAGNI.)*

## Bestehende Daten

Die Datenbank-Umstellung trägt für alle bestehenden Kategorien alle heute existierenden Nutzer als
Mitglieder ein. Für die Gruppe ändert sich dadurch zunächst nichts; der Admin räumt danach von Hand auf.

## Nicht-Ziele

- Keine privaten/unsichtbaren Kategorien.
- Keine Einladungen mit Annehmen/Ablehnen, keine Benachrichtigungen.
- Keine Rollen innerhalb einer Kategorie (z. B. Kategorie-Admin); nur Mitglied oder nicht.
- Kein Selbst-Austreten.

## Anti-Ziele

- Bestehende Punkte, Verlauf, Beweisbilder oder Reaktionen dürfen durch die Umstellung oder durch
  das Entfernen eines Mitglieds nicht verloren gehen oder sich verändern.
- Kein Moment nach dem Deploy, in dem die Kategorien leer wirken oder niemand Punkte vergeben kann.

## Ansätze

1. **Eigene Mitgliedertabelle** (eine Zeile pro Kategorie und Person, Primärschlüssel aus beiden) —
   **gewählt.** Gleichzeitiges Hinzufügen kann nichts überschreiben, doppelte Einträge sind
   ausgeschlossen, Mitgliedsprüfungen sind eine einfache Abfrage, die Umstellung füllt sie per SQL.
2. Mitglieder als Liste (JSON) an der Kategorie — weniger Tabellen, aber gleichzeitiges Hinzufügen
   kann sich gegenseitig überschreiben, und jede Prüfung muss die Liste auspacken. Verworfen.
3. Ausschlussliste („alle außer …“) — wenig Umstellung, passt aber nicht zu „einladen“, und neue
   Nutzer wären automatisch überall drin. Verworfen.

## Wie (entschieden)

- Neue Migration `worker/migrations/0003_members.sql`: Tabelle `members(category_id, username,
  added_by, added_at, PRIMARY KEY(category_id, username))`, gefüllt mit allen Paaren aus den
  bestehenden `categories` × `users` (der Worker-Deploy spielt Migrationen vor dem Code ein).
- Mitglieder hinzufügen ist idempotent (schon Mitglied → kein Fehler).
- Mitgliedsprüfungen vergleichen Namen ohne Groß-/Kleinschreibung (`nameKey`), wie der übrige Code;
  gespeichert wird die Schreibweise aus `users`. *(Entscheidung von Claude.)*
- Kategorie löschen (Admin) entfernt auch ihre Mitglieder.
- `getCategory` liefert zusätzlich die Mitgliederliste und ob man selbst Mitglied ist, damit die App
  den Vergeben-Button, die Empfängerauswahl, die Bestätigen-Knöpfe und „Leute hinzufügen“ passend zeigt.
- In der App:
  - Kategorie erstellen: Mitglieder per Häkchen aus allen Nutzern auswählen; man selbst ist fest drin.
  - Kategorieseite: Für Mitglieder ein „Leute hinzufügen“-Button (Auswahl aus Nicht-Mitgliedern).
    Nicht-Mitglieder sehen keinen Vergeben-Button, keine Bestätigen-/Ablehnen-Knöpfe und keinen
    Hinzufügen-Button; ein kurzer Hinweis sagt, dass sie kein Mitglied sind.
  - Empfängerauswahl beim Vergeben: nur Mitglieder (ohne einen selbst).
- In der Verwaltung: pro Kategorie ein Eintrag „Mitglieder“, der die Liste zeigt, mit Hinzufügen
  (Auswahl aus allen übrigen Nutzern) und Entfernen (mit Rückfrage).
- Service-Worker-Cache wird hochgezählt, damit installierte Apps die neue Version laden.

## Dem Umsetzer überlassen

Genaue Aktionsnamen und Antwortformen, Texte und Gestaltung der neuen Sheets im bestehenden Stil,
wie die App mit dem Fehler `not_member` umgeht (Meldung plus Neuladen ist ausreichend), und das
Zusammenspiel mit dem Cache und den optimistischen Einträgen.
