// Minimaler Nachbau der SpreadsheetApp-API, soweit sheetStore.js sie nutzt.
// Wie echte Sheets: ein führendes Apostroph erzwingt Text und wird nicht gespeichert.
// `writes` protokolliert die rohen geschriebenen Werte.
function createFakeSpreadsheet(sheets) {
  const data = {};
  const writes = [];
  const stored = (v) => (typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v);
  for (const [name, rows] of Object.entries(sheets)) data[name] = rows.map((r) => r.slice());
  return {
    data,
    writes,
    getSheetByName(name) {
      if (!data[name]) return null;
      const rows = data[name];
      return {
        getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
        deleteRow: (n) => { rows.splice(n - 1, 1); },
        appendRow: (arr) => {
          writes.push(...arr);
          rows.push(arr.map(stored));
        },
        getRange: (row, col) => ({
          setValue: (v) => {
            writes.push(v);
            while (rows.length < row) rows.push([]);
            rows[row - 1][col - 1] = stored(v);
          },
        }),
      };
    },
  };
}

module.exports = { createFakeSpreadsheet };
