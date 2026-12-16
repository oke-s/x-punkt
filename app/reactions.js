// Reaktionen an Vergaben: Zählung, Umschalten und die Knopfreihe im Verlauf.
import { escapeHtml } from './format.js';

export const REACTIONS = ['😂', '🔥', '👎'];

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// [{ emoji, count, mine, names }] – immer alle drei, in fester Reihenfolge.
export function summarize(reactions, me) {
  const list = reactions || [];
  return REACTIONS.map((emoji) => {
    const names = list.filter((r) => r.emoji === emoji).map((r) => r.username);
    return { emoji, count: names.length, mine: names.some((n) => same(n, me)), names };
  });
}

// Eigene Reaktion setzen, ersetzen oder (gleiches Emoji) entfernen.
// Gibt das neue Array und das an den Server zu sendende Emoji ('' = entfernen) zurück.
export function toggleReaction(reactions, me, emoji) {
  const list = reactions || [];
  const mine = list.find((r) => same(r.username, me));
  const others = list.filter((r) => !same(r.username, me));
  if (mine && mine.emoji === emoji) return { emoji: '', reactions: others };
  return { emoji, reactions: [...others, { emoji, username: me }] };
}

export function reactionRow(pointId, reactions, me) {
  const buttons = summarize(reactions, me).map((s) => {
    const cls = 'react' + (s.mine ? ' mine' : '') + (s.count ? '' : ' empty');
    const title = s.count ? `${s.emoji} ${s.names.join(', ')}` : '';
    const label = s.count ? `${s.emoji} <span class="n">${s.count}</span>` : s.emoji;
    return `<button type="button" class="${cls}" data-react="${s.emoji}" data-point="${escapeHtml(pointId)}" aria-pressed="${s.mine}" title="${escapeHtml(title)}">${label}</button>`;
  });
  return `<div class="reactions">${buttons.join('')}</div>`;
}

// Die eigene Reaktion ('' = keine).
export function myEmoji(reactions, me) {
  const mine = (reactions || []).find((r) => same(r.username, me));
  return mine ? mine.emoji : '';
}

// Führt Aufgaben mit gleichem Schlüssel nacheinander aus (verschiedene Schlüssel parallel).
// So erreicht jede Anfrage den Server erst, wenn die vorige beantwortet ist.
export function serialByKey() {
  const tails = new Map();
  return (key, task) => {
    const prev = tails.get(key) || Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
  };
}
