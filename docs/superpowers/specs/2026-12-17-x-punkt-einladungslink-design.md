# Einladungslink – Design

## Warum
Bisher legt der Admin jede Person mit Name **und** Passwort an und muss das Passwort weitergeben. Künftig vergibt der Admin nur den Namen und schickt einen persönlichen Link, über den die Person ihr Passwort selbst setzt. Derselbe Link dient bei „Passwort vergessen“.

## Ziele
- Admin legt Person mit Namen an (optional direkt in Kategorien) und erhält einen Einmal-Link.
- Die Person öffnet den Link, setzt nur ihr Passwort und ist danach angemeldet.
- Admin kann für jede bestehende Person einen Link zum Passwort-Neusetzen erzeugen.

## Nicht-Ziele
- Keine Selbst-Registrierung ohne Link, kein Gruppen-Link.
- Eingeladene wählen ihren Namen nicht selbst.
- Kein „Passwort vergessen“-Knopf auf dem Anmeldebildschirm (man fragt den Admin).
- Kein Versand per Mail/SMS – der Admin teilt den Link selbst.

## Festgelegt
- Persönlicher Einmal-Link pro Person (nicht ein Gruppen-Link).
- Admin setzt den Namen, die eingeladene Person nur ihr Passwort.
- Eingeladene sind **sofort sichtbar** (in Kategorien, als Empfänger von Punkten), auch bevor sie ein Passwort gesetzt haben.
- Derselbe Mechanismus für „Passwort vergessen“.

## Ansätze
1. **Konto sofort anlegen, Link setzt das Passwort** (gewählt): Das Konto entsteht ohne Passwort (heute schon nicht anmeldbar, weil `hash` leer). Ein Link-Token in eigener Tabelle erlaubt einmalig, das Passwort zu setzen. Passt direkt zu „sofort sichtbar“ und deckt „Passwort vergessen“ ohne Extraweg ab.
2. Konto erst beim Einlösen anlegen: widerspricht „sofort sichtbar“ und braucht für „Passwort vergessen“ einen zweiten Weg – verworfen.

## Ablauf
**Verwaltung**
- „Person einladen“: Name eingeben, Kategorien per Chips anhaken (keine vorausgewählt) → Konto ohne Passwort, Mitgliedschaften, Link. Ergebnis-Ansicht mit dem Link, „Kopieren“ und „Teilen“ (Teilen-Menü des Geräts, wo vorhanden).
- In der Personenliste: Status „eingeladen“ für Konten ohne Passwort; pro Person ein Knopf „Link zum Passwort setzen“, der einen neuen Link erzeugt.
- Ein neuer Link für dieselbe Person macht ältere, unbenutzte Links ungültig.
- Das bisherige Anlegen mit Passwort und das Passwort-Setzen durch den Admin entfallen in der Oberfläche (Backend-Aktionen bleiben erhalten).

**Eingeladene Person**
- Link: `https://oke-s.github.io/x-punkt/#/einladung/<token>` (der Token steht hinter `#` und geht damit nie an GitHub Pages).
- Die App zeigt „Hallo <Name>, setz dein Passwort für X-Punkt“ (bei Neusetzen: „Setz ein neues Passwort“), Passwortfeld (zweimal), Knopf. Danach ist die Person angemeldet und landet auf der Startseite.
- Fehler mit klarer Meldung: Link unbekannt, schon benutzt oder abgelaufen → „Dieser Link gilt nicht mehr. Frag nach einem neuen.“
- Ist auf dem Gerät schon jemand angemeldet, wird diese Anmeldung durch die neue ersetzt.

## Regeln
- Link gilt **7 Tage** und **einmal**.
- Gespeichert wird nur der SHA-256 des Tokens, nicht der Token selbst. Token: zufällig, mindestens 128 Bit.
- Beim Einlösen: Passwort setzen, alte Sitzungen der Person beenden (Token leeren), neue Sitzung ausgeben – in einem Schritt, damit ein Link nicht doppelt eingelöst werden kann.
- Passwortregeln wie bisher (nicht leer, höchstens 100 Zeichen). Namensregeln wie bisher (höchstens 30 Zeichen, eindeutig ohne Groß/Klein).

## Dem Umsetzer überlassen
- Tabellen- und Aktionsnamen, genaue Texte der Meldungen (im Ton der App), Aussehen der Link-Ansicht.
