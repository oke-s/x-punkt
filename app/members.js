// Mögliche Empfänger beim Vergeben: Mitglieder ohne einen selbst.
// Ältere Daten ohne Mitgliederliste (Cache, alter Worker): wie bisher alle Nutzer.
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

export function recipientsOf(members, users, me) {
  return (members || users || []).filter((u) => !same(u, me));
}
