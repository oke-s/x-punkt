// Glückwunsch als Bild teilen: Karte im App-Stil (immer hell) per Canvas zeichnen, dann teilen oder herunterladen.
import { newsHeadline, newsLine, sumText } from './news.js';

const W = 1080;
const ROW = 118;
const MAX_LINES = 6;
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function cardLines(data, name = '', maxLines = MAX_LINES) {
  const head = newsHeadline(data.points);
  const title = name ? head.title.replace(/!$/, `, ${name}!`) : head.title;
  const lines = data.points.slice(0, maxLines).map(newsLine);
  const hidden = data.points.length - lines.length + (data.more || 0);
  if (hidden > 0) lines.push(`und ${hidden} weitere`);
  return { title, sum: sumText(head.sum), lines, footer: 'X-Punkt' };
}

export function shareMode(nav) {
  try {
    return typeof nav.canShare === 'function' && nav.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })
      ? 'share'
      : 'download';
  } catch {
    return 'download';
  }
}

// Text auf maximale Breite kürzen (mit …).
function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

function draw(data, name) {
  const card = cardLines(data, name);
  const neg = newsHeadline(data.points).sum < 0;
  const H = 620 + card.lines.length * ROW; // Höhe passt sich der Zahl der Zeilen an
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f1f1f6';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(70, 70, W - 140, H - 220, 56);
  else ctx.rect(70, 70, W - 140, H - 220);
  ctx.fill();
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#1f1b66';
  ctx.font = `800 72px ${FONT}`;
  ctx.fillText(fit(ctx, card.title, W - 280), 140, 200);
  ctx.fillStyle = neg ? '#e5484d' : '#2eaf68';
  ctx.font = `800 116px ${FONT}`;
  ctx.fillText(card.sum, 140, 340);
  card.lines.forEach((line, i) => {
    const y = 470 + i * ROW;
    if (i) {
      ctx.fillStyle = '#ebebf2';
      ctx.fillRect(140, y - 62, W - 280, 3);
    }
    const reason = i < Math.min(MAX_LINES, data.points.length) ? data.points[i].reason : ''; // nicht für „und N weitere“
    ctx.fillStyle = '#2c2a4f';
    ctx.font = `700 46px ${FONT}`;
    ctx.fillText(fit(ctx, line, W - 280), 140, reason ? y - 12 : y + 8);
    if (reason) {
      ctx.fillStyle = '#8c8ca3';
      ctx.font = `500 34px ${FONT}`;
      ctx.fillText(fit(ctx, reason, W - 280), 140, y + 34);
    }
  });
  ctx.font = `800 56px ${FONT}`;
  ctx.fillStyle = '#1f1b66';
  ctx.fillText('X', 140, H - 62);
  ctx.fillStyle = '#d24b39';
  ctx.fillText('-Punkt', 140 + ctx.measureText('X').width, H - 62);
  return canvas;
}

export async function shareNews(data, name = '') {
  const canvas = draw(data, name);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('canvas');
  const file = new File([blob], 'x-punkt.png', { type: 'image/png' });
  if (shareMode(navigator) === 'share') {
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      if (err && err.name !== 'AbortError') throw err; // Abbrechen ist kein Fehler
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'x-punkt.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
