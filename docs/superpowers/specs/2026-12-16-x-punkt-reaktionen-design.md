# X-Punkt: Reaktionen an Vergaben – Design (kurz)

## Absicht

Den Verlauf geselliger machen: Jede eingeloggte Person kann auf eine Vergabe mit 😂, 🔥 oder 👎 reagieren. Reaktionen ändern nichts an Punkten oder Ranglisten.

## Ziele

- Pro Person und Vergabe **eine** Reaktion aus der festen Auswahl 😂 🔥 👎.
  - Antippen setzt sie, ein anderes Emoji ersetzt sie, dasselbe nochmal antippen nimmt sie weg.
- Reaktionen gibt es im Verlauf (bestätigte Vergaben) und bei offenen Vergaben.
- Jede eingeloggte Person darf reagieren, auch die Beteiligten.
- Unter dem Eintrag steht eine schmale Reihe `[😂 2] [🔥 1] [👎]`:
  - Die eigene Reaktion ist hervorgehoben.
  - Emojis ohne Reaktion erscheinen blass.
  - Langes Drücken auf ein Emoji zeigt, wer so reagiert hat (z. B. „😂 Ben, Anna“).
- Die Reaktion erscheint sofort (optimistisch). Schlägt das Speichern fehl, springt sie zurück und es erscheint eine kurze Meldung.

## Nicht-Ziele

- Keine freien Emojis, keine Kommentare, keine Benachrichtigungen.
- Keine Admin-Verwaltung für Reaktionen.

## Anti-Ziele

- Das Antippen eines Eintrags öffnet weiterhin die Beweisbilder. Ein Tipp auf eine Reaktion darf das nicht auslösen.
- Der Verlauf darf nicht merklich langsamer laden.
  - Reaktionen kommen mit `getCategory`, in einer zusätzlichen Abfrage pro Kategorie.

## Ansätze

1. **Eigene Tabelle `reactions`** mit dem Schlüssel (Vergabe, Person). **Gewählt.**
   - „Eine pro Person“ erzwingt dann die Datenbank.
   - Laden geht mit einer Abfrage pro Kategorie.
2. Reaktionen als JSON-Spalte an `points`.
   - Verworfen: Gleichzeitiges Reagieren überschreibt sich gegenseitig.
3. Mehrere Reaktionen pro Person (Slack-Stil).
   - Im Gespräch verworfen: Bei drei Emojis bringt das kaum etwas, und die Zahlen sind weniger ehrlich.

## Festgelegt

- **Speicher:** D1-Migration `0002_reactions.sql`.
  - Tabelle `reactions(point_id TEXT, username TEXT, emoji TEXT, created_at TEXT, PRIMARY KEY(point_id, username))`.
  - Dazu ein Index auf `point_id`.
- **Aktion `react { pointId, emoji }`** (eingeloggt):
  - `emoji` muss eines von 😂 🔥 👎 sein, sonst `invalid_input`. Ein leeres `emoji` entfernt die eigene Reaktion.
  - Die Vergabe muss existieren, sonst `not_found`. Sie muss offen oder bestätigt sein, sonst `not_allowed`.
  - Setzen läuft über Upsert, Entfernen über Delete.
  - Die Antwort enthält die neuen Reaktionen dieser Vergabe.
  - Die Wartungsmeldung gilt wie für jede andere Aktion.
- **`getCategory`:** Jeder Eintrag in `history` und `open` bekommt `reactions: [{ emoji, username }]`. Die Zählung macht die App.
- **Löschen:**
  - Admin löscht eine Vergabe oder Kategorie: Ihre Reaktionen werden mitgelöscht.
  - Abgelehnte oder zurückgezogene Vergaben: Ihre Reaktionen bleiben in der Datenbank, werden aber nirgends gezeigt, weil diese Vergaben nicht angezeigt werden.
- **App:**
  - Reaktionsreihe in `historyItem` und `openItem`.
  - Klicks auf die Reihe stoppen das Öffnen der Beweisbilder.
  - Optimistisches Update im zwischengespeicherten Kategoriestand.
  - Service-Worker-Version wird erhöht.
- **Dev-Server und Tests:** Die neue Migration läuft automatisch mit, weil `dev/d1.js` alle Migrationen ausführt. Falls nicht, wird das in der Umsetzung ergänzt.

## Dem Umsetzenden überlassen

- Das genaue Aussehen der Reihe im bestehenden Stil.
- Wie das lange Drücken umgesetzt wird (Popover oder `title`, Hauptsache auf dem Handy bedienbar).
- Wie Fehlermeldungen beim Rücksprung erscheinen. Dafür gibt es schon einen Mechanismus (`flash`/Status).
