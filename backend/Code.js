// Apps-Script-Einstieg. Wird als Web-App veröffentlicht ("Ausführen als: Ich", "Zugriff: Jeder").
// Nutzt handleRequest (logic.js) und createSheetStore/SHEET_COLUMNS (sheetStore.js) aus dem globalen Scope.

function doPost(e) {
  let result;
  let body = null;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    result = { ok: false, error: 'invalid_input' };
  }
  if (!result) {
    result = handleRequest(body, createSheetStore(SpreadsheetApp.getActiveSpreadsheet()), appsScriptDeps());
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: 'X-Punkt läuft' })).setMimeType(
    ContentService.MimeType.JSON
  );
}

function appsScriptDeps() {
  return {
    sha256Hex(s) {
      const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
      return bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
    },
    uuid: () => Utilities.getUuid(),
    now: () => new Date().toISOString(),
    saveFile(name, base64) {
      const blob = Utilities.newBlob(Utilities.base64Decode(base64), 'image/jpeg', name);
      return proofFolder().createFile(blob).getId();
    },
    readFile(fileId) {
      return Utilities.base64Encode(DriveApp.getFileById(fileId).getBlob().getBytes());
    },
    trashFile(fileId) {
      DriveApp.getFileById(fileId).setTrashed(true);
    },
    withLock(fn) {
      const lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        const result = fn();
        SpreadsheetApp.flush(); // Schreibzugriffe sichtbar machen, bevor der nächste Request den Lock bekommt
        return result;
      } finally {
        lock.releaseLock();
      }
    },
  };
}

const PROOF_FOLDER_KEY = 'PROOF_FOLDER_ID';

function proofFolder() {
  const id = PropertiesService.getScriptProperties().getProperty(PROOF_FOLDER_KEY);
  if (!id) throw new Error('Beweis-Ordner fehlt – setupSheets() ausführen');
  return DriveApp.getFolderById(id);
}

// Einmal im Editor ausführen: legt fehlende Tabellenblätter mit Kopfzeilen und den
// privaten Drive-Ordner für Beweisbilder an.
function setupSheets() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(PROOF_FOLDER_KEY)) {
    props.setProperty(PROOF_FOLDER_KEY, DriveApp.createFolder('X-Punkt Beweise').getId());
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEET_COLUMNS).forEach((name) => {
    let sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(SHEET_COLUMNS[name]);
    } else {
      // Fehlende Spalten (z. B. nach einem Update) hinten anfügen; Daten bleiben unberührt.
      const width = sheet.getLastColumn();
      const header = sheet.getRange(1, 1, 1, width).getValues()[0].map((h) => String(h).trim());
      const missing = SHEET_COLUMNS[name].filter((key) => header.indexOf(key) < 0);
      if (missing.length) sheet.getRange(1, width + 1, 1, missing.length).setValues([missing]);
    }
    sheet.setFrozenRows(1);
    // Als Text formatieren, damit z. B. Passwort "0123" nicht zur Zahl 123 wird.
    sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getLastColumn()).setNumberFormat('@');
  });
}
