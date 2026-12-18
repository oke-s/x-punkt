// Glückwunsch-Dialog: reine Helfer für Überschrift, Zeilen und Takt der Abfrage.
import { formatAmount } from './format.js';

const CHECK_EVERY = 60000;

export function newsHeadline(points) {
  const sum = points.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  return sum < 0 ? { tone: 'minus', title: '😬 Autsch!', sum } : { tone: 'plus', title: '🎉 Glückwunsch!', sum };
}

export function newsLine(p) {
  const cat = p.category.emoji ? `${p.category.emoji} ${p.category.name}` : p.category.name;
  return `${formatAmount(p.amount)} von ${p.from} · ${cat}`;
}

export function sumText(sum) {
  const n = sum === 0 ? '±0' : formatAmount(sum);
  return `${n} ${Math.abs(sum) === 1 ? 'Punkt' : 'Punkte'}`;
}

export function shouldCheck(lastAt, now) {
  return !lastAt || now - lastAt >= CHECK_EVERY;
}
