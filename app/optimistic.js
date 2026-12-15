// Noch nicht bestätigte Punktevergaben in die angezeigten Kategoriedaten einrechnen.
export function applyPending(data, pending) {
  if (!pending.length) return data;
  const points = new Map(data.ranking.map((r) => [r.username, r.points]));
  for (const p of pending) {
    if (points.has(p.to)) points.set(p.to, points.get(p.to) + p.amount);
  }
  const rows = [...points].map(([username, pts]) => ({ username, points: pts }));
  rows.sort((a, b) => b.points - a.points || a.username.localeCompare(b.username, 'de'));
  const ranking = rows.map((r) => ({
    rank: 1 + rows.filter((o) => o.points > r.points).length,
    username: r.username,
    points: r.points,
  }));
  const history = [...pending].reverse().map((p) => ({ ...p, pending: true })).concat(data.history);
  return { ...data, ranking, history };
}
