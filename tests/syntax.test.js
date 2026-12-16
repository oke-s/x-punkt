const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// app.js und admin.js laufen nur im Browser; so fällt ein Syntaxfehler trotzdem in der Suite auf.
test('every app module parses', () => {
  const dir = path.join(__dirname, '..', 'app');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', path.join(dir, f)], { stdio: 'pipe' }), f);
  }
});
