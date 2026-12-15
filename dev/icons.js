// Rendert app/icons/icon.svg mit Chrome (headless) in die PNG-Größen der App:
//   icon-180.png  – iPhone-Homescreen (apple-touch-icon)
//   icon-192.png, icon-512.png – Manifest (Android, Desktop)
//   icon-maskable-512.png – Android schneidet rund/eckig zu: Zeichen verkleinert in der sicheren Zone
// Aufruf: node dev/icons.js   (CHROME=/pfad/zu/chrome, falls Chrome woanders liegt)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ICONS = path.join(__dirname, '..', 'app', 'icons');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const svg = fs.readFileSync(path.join(ICONS, 'icon.svg'), 'utf8');
// Sichere Zone für maskable Icons: Kreis mit 80 % Durchmesser. Zeichen (Mitte ca. 275/256) auf 72 % verkleinern.
const maskable = svg.replace('<g id="glyph">', '<g id="glyph" transform="translate(256 256) scale(.72) translate(-275 -256)">');
if (maskable === svg) throw new Error('<g id="glyph"> nicht gefunden in icon.svg');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-icons-'));
function render(source, size, file) {
  const html = path.join(tmp, `${file}.html`);
  const src = 'data:image/svg+xml;base64,' + Buffer.from(source).toString('base64');
  fs.writeFileSync(html, `<!DOCTYPE html><html><body style="margin:0;overflow:hidden"><img src="${src}" width="${size}" height="${size}" style="display:block"></body></html>`);
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    `--window-size=${size},${size}`, `--screenshot=${path.join(ICONS, file)}`, `file://${html}`,
  ], { stdio: 'ignore' });
}

render(svg, 180, 'icon-180.png');
render(svg, 192, 'icon-192.png');
render(svg, 512, 'icon-512.png');
render(maskable, 512, 'icon-maskable-512.png');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('ok');
