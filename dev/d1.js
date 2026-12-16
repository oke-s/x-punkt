// D1-kompatibler Adapter auf node:sqlite (Tests und Dev-Server, kein Cloudflare nötig).
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function checkValues(values) {
  values.forEach((v, i) => {
    if (v === undefined) throw new Error('D1_TYPE_ERROR: Type \'undefined\' not supported for value (index ' + i + ')');
  });
  return values;
}

function createD1(file = ':memory:') {
  const sqlite = new DatabaseSync(file);
  sqlite.exec('PRAGMA foreign_keys = ON');

  function statement(sql, values) {
    const stmt = {
      sql,
      values,
      bind(...v) { return statement(sql, checkValues(v)); },
      _run() {
        const r = sqlite.prepare(sql).run(...values);
        return { success: true, meta: { changes: Number(r.changes) } };
      },
      _all() {
        const results = sqlite.prepare(sql).all(...values).map((r) => ({ ...r }));
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() { return stmt._run(); },
      async all() { return stmt._all(); },
      async first(col) {
        const row = sqlite.prepare(sql).get(...values);
        if (!row) return null;
        return col === undefined ? { ...row } : row[col];
      },
    };
    return stmt;
  }

  return {
    prepare(sql) { return statement(sql, []); },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => (/^\s*select\b/i.test(s.sql) ? s._all() : s._run()));
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql) { sqlite.exec(sql); },
    close() { sqlite.close(); },
  };
}

async function applyMigrations(db) {
  const dir = path.join(__dirname, '..', 'worker', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
}

module.exports = { createD1, applyMigrations };
