// Minimaler Nachbau der SpreadsheetApp-API, soweit sheetStore.js sie nutzt.
function createFakeSpreadsheet(sheets) {
  const data = {};
  for (const [name, rows] of Object.entries(sheets)) data[name] = rows.map((r) => r.slice());
  return {
    data,
    getSheetByName(name) {
      if (!data[name]) return null;
      const rows = data[name];
      return {
        getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
        appendRow: (arr) => { rows.push(arr.slice()); },
        getRange: (row, col) => ({
          setValue: (v) => {
            while (rows.length < row) rows.push([]);
            rows[row - 1][col - 1] = v;
          },
        }),
      };
    },
  };
}

module.exports = { createFakeSpreadsheet };
