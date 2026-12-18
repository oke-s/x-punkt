# Glückwunsch-Dialog – Design

## Warum
Wer Punkte bekommt, soll es mitbekommen und sich freuen (oder lachen) – nicht erst, wenn er zufällig in den Verlauf schaut. Der Dialog ist außerdem der erste Ort, von dem aus man etwas als Bild in die Gruppe teilen kann (mehr Interaktion über die App hinaus).

## Ziele
- Sobald ein Punkt für mich **zählt** (bestätigt bzw. sofort gezählt), sehe ich beim nächsten Öffnen der App bzw. beim Zurückkehren zur App einen Dialog – auf jeder Seite.
- Mehrere neue Punkte seit dem letzten Mal → **ein** Dialog mit allen.
- Plus und Minus mit eigenem Ton.
- Jeder Punkt wird nur einmal gezeigt, geräteübergreifend.
- Teilen des Glückwunschs als Bild.

## Nicht-Ziele
- Keine Push-Benachrichtigungen (App muss offen sein bzw. geöffnet werden).
- Keine Glückwünsche für offene (noch nicht zählende), abgelehnte oder zurückgezogene Punkte.
- Kein Nachholen alter Punkte beim ersten Mal.
- Kein Dialog für den, der vergeben hat.

## Festgelegt
- Plus und Minus bekommen beide einen Dialog, mit eigenem Ton: Plus „🎉 Glückwunsch!“ mit Konfetti, Minus „😬 Autsch!“ ohne Konfetti. Gemischt: Überschrift nach Summe (≥ 0 Glückwunsch, < 0 Autsch).
- Inhalt je Punkt: von wem, wie viele, Kategorie (Emoji + Name), Grund. Dazu Summe und – bei genau einer Kategorie – der aktuelle Platz darin.
- Knöpfe: „Ansehen“ (öffnet die Kategorie; bei mehreren Kategorien die mit dem neuesten Punkt), „Teilen“ (als Bild), „Schließen“.
- „Gesehen“ merkt sich der Server pro Person (ein Zeitstempel). Beim allerersten Mal wird der Zeitstempel auf jetzt gesetzt, ohne Dialog.

## Ansätze
1. **Server merkt sich „gesehen bis“ pro Person** (gewählt): neue Spalte am Nutzer, eine Aktion liefert alle seither für mich zählenden Punkte über alle Kategorien, eine Aktion setzt den Zeitstempel. Geräteübergreifend, eine Anfrage beim Öffnen.
2. Nur im Gerät (localStorage) merken: kein Server-Umbau, aber derselbe Glückwunsch käme auf jedem Gerät erneut – verworfen, weil „nur einmal“ gewünscht ist.
3. Aus den Kategorie-Daten in der App zusammensuchen: bräuchte alle Kategorien zu laden – zu viele Anfragen, verworfen.

## Regeln
- Ein Punkt zählt als „neu für mich“, wenn: Empfänger bin ich, er zählt (`bestätigt`; alte Punkte ohne Status ohne Zeitstempel zählen nicht als neu), und sein Zählzeitpunkt (`decided_at`) liegt nach meinem „gesehen bis“.
- „Gesehen bis“ wird erst gesetzt, wenn ich den Dialog schließe (egal welcher Knopf) – auf den Zählzeitpunkt des neuesten gezeigten Punkts, nicht auf „jetzt“, damit nichts verloren geht, was währenddessen dazukommt.
- Abfrage beim App-Start (eingeloggt) und wenn die App wieder sichtbar wird, höchstens einmal pro Minute; nicht auf der Einladungs-/Anmeldeseite und nicht, solange schon ein Dialog offen ist.
- Höchstens die 20 neuesten Punkte werden einzeln gezeigt, darüber „und N weitere“.

## Teilen als Bild
- Das Bild wird in der App gezeichnet (Canvas, keine fremden Bibliotheken): Karte im App-Stil (aktuelles Hell/Dunkel egal – immer hell), Überschrift, die Punkte, Summe, „X-Punkt“ als Absender.
- Teilen über das Teilen-Menü des Geräts mit Datei (`navigator.share` mit `files`); wo das nicht geht, wird das Bild heruntergeladen.

## Dem Umsetzer überlassen
- Namen von Spalte und Aktionen, genaue Texte im Ton der App, Konfetti-Umsetzung (leicht, respektiert „Bewegung reduzieren“), Layout von Dialog und Bild.
