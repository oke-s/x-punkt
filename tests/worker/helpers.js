const { createD1, applyMigrations } = require('../../dev/d1.js');

async function freshDb() {
  const db = createD1();
  await applyMigrations(db);
  return db;
}

let n = 0;
const uid = (p) => p + '-' + ++n;

module.exports = { freshDb, uid };
