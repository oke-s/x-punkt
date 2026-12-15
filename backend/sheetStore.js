// Store auf Google-Sheet-Basis. Läuft in Apps Script und (mit Fake-Sheet) in Node.
// Spalten werden über die Kopfzeile gefunden, nicht über die Position.

const SHEET_COLUMNS = {
  Nutzer: ['username', 'password', 'salt', 'hash', 'token'],
  Kategorien: ['id', 'name', 'created_by', 'created_at', 'emoji'],
  // status: offen | bestätigt | abgelehnt | zurückgezogen; leer = bestätigt (Vergaben von vor der Bestätigungspflicht)
  Punkte: ['id', 'category_id', 'from_user', 'to_user', 'amount', 'reason', 'created_at', 'status', 'decided_by', 'decided_at'],
  Beweise: ['id', 'point_id', 'file_id', 'uploaded_by', 'created_at'],
};

function cellToString(v) {
  if (v instanceof Date) return v.toISOString();
  return String(v == null ? '' : v).trim();
}

// Führendes Apostroph erzwingt Text: verhindert, dass Nutzereingaben als Formel
// (=IMAGE(...), +..., -...) ausgeführt oder zu Zahl/Datum umgewandelt werden.
// Sheets speichert das Apostroph nicht mit.
function toCell(v) {
  return typeof v === 'string' && v !== '' ? "'" + v : v;
}

function createSheetStore(spreadsheet) {
  function table(name) {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet) throw new Error('Tabellenblatt "' + name + '" fehlt – setupSheets() ausführen');
    const values = sheet.getDataRange().getValues();
    const header = (values[0] || []).map((h) => cellToString(h));
    const col = {};
    SHEET_COLUMNS[name].forEach((key) => {
      const idx = header.indexOf(key);
      if (idx < 0) throw new Error('Spalte "' + key + '" fehlt im Blatt "' + name + '" – setupSheets() ausführen');
      col[key] = idx;
    });
    return { sheet, values, col };
  }

  function readRows(name, keyField) {
    const { values, col } = table(name);
    const rows = [];
    for (let r = 1; r < values.length; r++) {
      const obj = {};
      SHEET_COLUMNS[name].forEach((key) => { obj[key] = cellToString(values[r][col[key]]); });
      if (obj[keyField]) rows.push(obj);
    }
    return rows;
  }

  function append(name, obj) {
    const { sheet, col } = table(name);
    const width = Math.max(...Object.values(col)) + 1;
    const row = new Array(width).fill('');
    SHEET_COLUMNS[name].forEach((key) => { row[col[key]] = obj[key] == null ? '' : toCell(obj[key]); });
    sheet.appendRow(row);
  }

  function update(name, keyField, keyValue, fields) {
    const { sheet, values, col } = table(name);
    for (let r = 1; r < values.length; r++) {
      if (cellToString(values[r][col[keyField]]) === keyValue) {
        Object.keys(fields).forEach((key) => {
          if (key in col) sheet.getRange(r + 1, col[key] + 1).setValue(toCell(fields[key]));
        });
        return;
      }
    }
  }

  function remove(name, keyField, keyValue) {
    const { sheet, values, col } = table(name);
    for (let r = 1; r < values.length; r++) {
      if (cellToString(values[r][col[keyField]]) === keyValue) {
        sheet.deleteRow(r + 1);
        return;
      }
    }
  }

  return {
    getUsers: () => readRows('Nutzer', 'username'),
    updateUser: (username, fields) => update('Nutzer', 'username', username, fields),
    getCategories: () => readRows('Kategorien', 'id'),
    addCategory: (c) => append('Kategorien', c),
    getPoints: () => readRows('Punkte', 'id').map((p) => ({ ...p, amount: Number(p.amount) || 0 })),
    addPoint: (p) => append('Punkte', p),
    updatePoint: (id, fields) => update('Punkte', 'id', id, fields),
    getProofs: () => readRows('Beweise', 'id'),
    addProof: (p) => append('Beweise', p),
    deleteProof: (id) => remove('Beweise', 'id', id),
  };
}

if (typeof module !== 'undefined') module.exports = { createSheetStore, SHEET_COLUMNS };
