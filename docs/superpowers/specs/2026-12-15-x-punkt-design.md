# X-Punkt – Design

## Zweck
Eine Spaß-Rangliste für einen Freundeskreis: Jeder legt Kategorien an (z. B. „Bier“ → „Bier-Punkt“) und vergibt Punkte an Personen. Wenig Aufwand und keine laufenden Kosten zählen mehr als Perfektion.

## Ziele
- Login mit persönlichem Nutzernamen und Passwort.
- Jeder darf Kategorien anlegen.
- Pro Kategorie gibt es eine Rangliste; die Punkte heißen immer `<Kategorie>-Punkt`.
- **Punktevergabe:** Jeder kann jedem Punkte geben, auch sich selbst, positiv und negativ.
- Ein Verlauf pro Kategorie zeigt, wer wem wann wie viele Punkte gegeben hat (optional mit Grund).
- Die App ist als PWA auf dem Handy-Homescreen installierbar.
- Der Admin verwaltet alles in einem Google Sheet.

## Nicht-Ziele
- Keine Selbstregistrierung: Nutzer legt der Admin im Sheet an.
- Kein Offline-Betrieb und keine Push-Benachrichtigungen.
- Kein Rechtesystem: Alle Nutzer sind gleichberechtigt; Korrekturen macht der Admin im Sheet.

## Anti-Ziele
- Passwörter dürfen nicht im Klartext lesbar bleiben, und das Sheet darf nicht öffentlich sein.
- Kein Server, keine Datenbank und kein Build-Tooling, das gewartet werden muss.

## Ansätze
1. **Google Sheet + Apps Script als Web-API** (gewählt): kostenlos und ohne Server; das Sheet bleibt privat und das Skript prüft Login und Schreibzugriffe. Nachteil: Jede Aktion dauert etwa 1–2 Sekunden.
2. **Sheet öffentlich direkt aus der App lesen und schreiben:** verworfen, weil damit Passwörter und Schreibrechte für jeden offen lägen.
3. **Eigener Server mit Datenbank:** verworfen, weil das dem Wunsch nach Einfachheit und dem Sheet als Backend widerspricht.

## Aufbau

### Google Sheet (drei Tabellenblätter)
- **Nutzer:** `username`, `password` (Startpasswort im Klartext, wird beim ersten Login durch `hash` ersetzt), `salt`, `hash`, `token`
- **Kategorien:** `id`, `name`, `created_by`, `created_at`
- **Punkte:** `id`, `category_id`, `from_user`, `to_user`, `amount` (ganze Zahl, ±), `reason`, `created_at`. Jede Vergabe ist eine eigene Zeile, der Verlauf ist also das Blatt selbst.

### Apps Script (Backend)
- Wird als Web-App veröffentlicht; die App ruft es per `fetch` auf.
- Aktionen: `login`, `listCategories`, `createCategory`, `getCategory` (Rangliste und Verlauf), `addPoints`, `listUsers`.
- Passwörter werden mit gesalzenem SHA-256 gehasht. Der Login liefert ein Token, das die App speichert und bei jedem Aufruf mitschickt.
- Gleichzeitige Schreibzugriffe werden über `LockService` serialisiert.

### PWA (Frontend)
- Statisches HTML, CSS und JavaScript ohne Framework, mit Manifest und Service Worker (nur für die Installierbarkeit).
- Gehostet kostenlos auf GitHub Pages.
- Bildschirme: Login → Kategorienliste mit „Neue Kategorie“ → Kategorie mit Rangliste, Verlauf und „+ Punkt vergeben“ (Person, Anzahl mit Standard +1, optionaler Grund).

## Dem Umsetzer überlassen
Optik, Fehlermeldungen, Ladeanzeigen, Format der Token und IDs sowie die Einrichtungsanleitung (Sheet anlegen, Skript veröffentlichen, GitHub Pages).
