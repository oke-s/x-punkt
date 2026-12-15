# X-Punkt – Emoji für Kategorien (kurz)

**Absicht:** Kategorien bekommen ein Emoji statt der Buchstaben-Kachel, damit sie auf einen Blick erkennbar sind. Tiere sind ausgeschlossen, weil Tier-Emojis schon die Personen darstellen.

**Ziele**
- Beim Erstellen optional ein Emoji wählen: Raster mit ca. 100 ausgesuchten Emojis in Gruppen (Essen & Trinken, Sport & Spiel, Alltag & Dinge, Gesichter, Symbole) **plus** Feld „anderes Emoji“ für die Emoji-Tastatur.
- Die Vorschlags-Chips bringen ihr Emoji mit: Bier 🍺, Pünktlichkeit ⏰, Sport ⚽, Kochen 🍳, Ausreden 🤷.
- Emoji erscheint auf der Startseite, in der Erstellen-Vorschau und oben auf der Kategorieseite.

**Nicht-Ziele:** keine spätere Änderung in der App; kein vollständiger Emoji-Picker mit Suche.

**Regeln**
- Erlaubt: genau **ein** Emoji (auch zusammengesetzte wie 🏳️‍🌈, 👨‍🍳, Flaggen, Hautfarben, Tasten wie 1️⃣). Kein Text.
- Verboten: Tier-Emojis – alle Tiere inkl. Fabelwesen (🐉 🦄), Tiergesichter (🐶 🐱 …), Katzen-Smileys (😺 …), die drei Affen (🙈 🙉 🙊) und jede Kombination, die ein Tier enthält (🐻‍❄️, 🐈‍⬛). *Entscheidung des Designers: Katzen-Smileys und Affen zählen als Tiere.*
- Kein Emoji gewählt → Buchstaben-Kachel wie bisher. Gilt auch für alle bestehenden Kategorien.
- Das Backend prüft verbindlich; Fehlercode `invalid_emoji`, Meldung: „Bitte genau ein Emoji wählen – Tiere sind schon für Personen vergeben.“

**Daten:** neue Spalte `emoji` im Blatt `Kategorien` (`setupSheets()` hängt sie an). `listCategories` und `getCategory` liefern `emoji` mit. Admin kann ein Emoji von Hand eintragen (README).

**Ansätze**
1. Ausgesuchtes Raster + freie Eingabe – **gewählt**: schnell bedienbar, trotzdem jedes Emoji möglich.
2. Nur Emoji-Tastatur: am einfachsten, aber man muss jedes Mal suchen; am Computer umständlich.
3. Vollständiger Picker mit Suche: bequemster, aber große Datenmenge und viel Aufwand für eine seltene Auswahl.

**Dem Builder überlassen:** genaue Emoji-Auswahl im Raster (keine Tiere), Gestaltung im bestehenden Stil, wie das Feld „anderes Emoji“ mehrere getippte Zeichen behandelt (letztes Emoji gewinnt).
