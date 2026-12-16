// Vergaben, die gerade gesendet werden, sofort in „Wartet auf Bestätigung“ zeigen.
// Rangliste und Verlauf ändern sich erst, wenn jemand Unbeteiligtes bestätigt.
export function applyPending(data, pending) {
  if (!pending.length) return data;
  const sending = [...pending]
    .reverse()
    .map((p) => ({ ...p, saving: true, canDecide: false, canWithdraw: false, proofs: [] }));
  return { ...data, open: sending.concat(data.open || []) };
}

// Antwort von addPoints (neue Zeile) als offenen Eintrag der vergebenden Person darstellen.
export function openFromPoint(p) {
  return {
    id: p.id,
    from: p.from_user,
    to: p.to_user,
    amount: p.amount,
    reason: p.reason || '',
    created_at: p.created_at,
    canDecide: false,
    canWithdraw: true,
    proofs: [],
  };
}

// Antwort von addPoints: offen (wartet auf Bestätigung) oder sofort gezählt (Kategorie mit zwei Mitgliedern).
export function savedPointEffect(p) {
  return p && p.status === 'bestätigt' ? 'counted' : 'open';
}
