// Dunkelmodus: folgt der Systemeinstellung (prefers-color-scheme), Farbschema Neutralgrau.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'app', f), 'utf8');
const darkBlock = () => {
  const css = read('styles.css');
  const m = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/);
  assert.ok(m, 'dark :root block missing');
  return m[1];
};

test('dark mode overrides every base color with Neutralgrau values', () => {
  const block = darkBlock();
  const expected = {
    '--bg': '#121214', '--card': '#1d1d21', '--ink': '#f2f2f5', '--text': '#d6d6db', '--muted': '#8d8d96',
    '--line': '#2b2b31', '--tile': '#2a2a31', '--accent-soft': '#3a2523', '--accent-text': '#ff9d8d',
    '--banner': '#2a2220', '--pos': '#4cd38a', '--neg': '#ff6b6f', '--danger': '#ff6b6f', '--mine': '#2b201f',
  };
  for (const [k, v] of Object.entries(expected)) assert.match(block, new RegExp(`${k}:\\s*${v};`), k);
});

test('light mode stays the default and form controls follow the scheme', () => {
  const css = read('styles.css');
  assert.match(css, /:root \{\s*--bg: #f1f1f6;/);
  assert.match(css, /color-scheme: light dark;/);
});

test('status bar color follows the scheme', () => {
  const html = read('index.html');
  assert.match(html, /<meta name="theme-color" content="#f1f1f6" media="\(prefers-color-scheme: light\)">/);
  assert.match(html, /<meta name="theme-color" content="#121214" media="\(prefers-color-scheme: dark\)">/);
});
