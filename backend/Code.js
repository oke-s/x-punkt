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
    // Umzug: Script Property READ_ONLY = '1' sperrt alle Schreibzugriffe (siehe exportAll).
    // Als Funktion, damit auch innerhalb des Locks der aktuelle Wert gilt.
    isReadOnly: () => PropertiesService.getScriptProperties().getProperty('READ_ONLY') === '1',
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

// ---- Export für den Umzug auf Cloudflare ----
// Einmal im Editor ausführen (und so oft wiederholen, bis "fertig" im Log steht).
// Legt im Drive den Ordner "X-Punkt Export" an: daten.json (Nutzer, Kategorien, Punkte, Beweise ohne
// file_id) und bilder-<n>.json mit je höchstens EXPORT_BATCH Bildern ([{ id, data }], Base64-JPEG).
// Setzt zuerst READ_ONLY, damit sich die Daten während des Exports nicht mehr ändern.
const EXPORT_FOLDER_KEY = 'EXPORT_FOLDER_ID';
const EXPORT_NEXT_KEY = 'EXPORT_NEXT';
const EXPORT_MISSING_KEY = 'EXPORT_MISSING';
const EXPORT_FAILS_KEY = 'EXPORT_FAILS';
const EXPORT_MAX_FAILS = 3;
const EXPORT_BATCH = 40;
const EXPORT_PASS_MS = 4.5 * 60 * 1000;

function exportAll(clock) {
  const now = clock || (() => Date.now());
  const deadline = now() + EXPORT_PASS_MS;
  const props = PropertiesService.getScriptProperties();

  let folderId = props.getProperty(EXPORT_FOLDER_KEY);
  if (!folderId) {
    folderId = DriveApp.createFolder('X-Punkt Export').getId();
    props.setProperty(EXPORT_FOLDER_KEY, folderId);
  }
  const folder = DriveApp.getFolderById(folderId);
  // Eine Datei wird immer komplett geschrieben; eine ältere mit gleichem Namen (Abbruch
  // zwischen Schreiben und Fortschritt) wird vorher in den Papierkorb gelegt.
  const writeFile = (name, content) => {
    const old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    folder.createFile(name, JSON.stringify(content), 'application/json');
  };

  const store = createSheetStore(SpreadsheetApp.getActiveSpreadsheet());
  // READ_ONLY setzen und Daten lesen unter dem Script-Lock: Eine Schreibanfrage, die schon läuft,
  // ist danach fertig, jede spätere sieht READ_ONLY (auch innerhalb ihres Locks).
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let snapshot = null;
  try {
    // War die App beschreibbar (READ_ONLY fehlt, z. B. nach Abbruch), ist ein früherer Fortschritt veraltet:
    // Er wird verworfen und es wird ein neuer Schnappschuss genommen.
    if (props.getProperty('READ_ONLY') !== '1') {
      [EXPORT_NEXT_KEY, EXPORT_MISSING_KEY, EXPORT_FAILS_KEY].forEach((k) => props.deleteProperty(k));
    }
    props.setProperty('READ_ONLY', '1');
    if (props.getProperty(EXPORT_NEXT_KEY) === null) {
      snapshot = {
        users: store.getUsers(),
        categories: store.getCategories(),
        points: store.getPoints(),
        proofs: store.getProofs().map((b) => ({ id: b.id, point_id: b.point_id, uploaded_by: b.uploaded_by, created_at: b.created_at })),
      };
    }
  } finally {
    lock.releaseLock();
  }
  if (snapshot) {
    // Reste eines früheren Exports (daten.json, bilder-*.json) dürfen sich nicht mit dem neuen mischen.
    const stale = folder.getFiles();
    while (stale.hasNext()) stale.next().setTrashed(true);
    writeFile('daten.json', snapshot);
    props.setProperty(EXPORT_NEXT_KEY, '0');
    props.setProperty(EXPORT_MISSING_KEY, '0');
  }

  // Die Beweisliste kommt aus dem Schnappschuss (daten.json), nicht aus dem aktuellen Sheet.
  const proofIds = (snapshot || JSON.parse(folder.getFilesByName('daten.json').next().getBlob().getDataAsString())).proofs.map((b) => b.id);
  const fileIds = {};
  store.getProofs().forEach((b) => { fileIds[b.id] = b.file_id; });

  const deps = appsScriptDeps();
  const isNotFound = (e) => /not found|no item with the given id|could not be found/i.test(String(e && e.message));
  let index = Number(props.getProperty(EXPORT_NEXT_KEY));
  let missing = Number(props.getProperty(EXPORT_MISSING_KEY)) || 0;
  while (index < proofIds.length) {
    if (now() >= deadline) {
      Logger.log('bitte nochmal ausführen');
      return;
    }
    let batchMissing = 0;
    // Fehlversuche je Beweis (JSON-Map in einer Script Property). Ein Beweis mit unbekanntem Fehlertext
    // (z. B. übersetzt) gilt nach EXPORT_MAX_FAILS Fehlversuchen als fehlend und wird nicht mehr gelesen.
    // Alle Beweise eines Stapels werden pro Durchgang versucht, damit jeder höchstens 3 Durchgänge kostet.
    const fails = JSON.parse(props.getProperty(EXPORT_FAILS_KEY) || '{}');
    const stuck = [];
    const batch = proofIds.slice(index, index + EXPORT_BATCH).map((id) => {
      let data = '';
      if ((fails[id] || 0) >= EXPORT_MAX_FAILS) {
        Logger.log('Bild fehlt in Drive: Beweis ' + id);
        batchMissing++;
        return { id, data };
      }
      try {
        if (!fileIds[id]) throw new Error('not found');
        data = deps.readFile(fileIds[id]);
      } catch (e) {
        if (!isNotFound(e)) {
          fails[id] = (fails[id] || 0) + 1;
          if (fails[id] < EXPORT_MAX_FAILS) {
            stuck.push('Beweis ' + id + ' (Versuch ' + fails[id] + '): ' + (e && e.message));
            return { id, data };
          }
        }
        Logger.log('Bild fehlt in Drive: Beweis ' + id);
        batchMissing++;
      }
      return { id, data };
    });
    if (stuck.length) {
      // Nichts geschrieben, Fortschritt bleibt: der Stapel wird beim nächsten Lauf wiederholt.
      props.setProperty(EXPORT_FAILS_KEY, JSON.stringify(fails));
      throw new Error('Export bleibt hängen bei ' + stuck.join('; '));
    }
    writeFile('bilder-' + (Math.floor(index / EXPORT_BATCH) + 1) + '.json', batch);
    index += batch.length;
    missing += batchMissing;
    props.setProperty(EXPORT_FAILS_KEY, '{}');
    props.setProperty(EXPORT_NEXT_KEY, String(index));
    props.setProperty(EXPORT_MISSING_KEY, String(missing));
  }
  Logger.log(missing ? 'fertig (' + missing + ' Bild(er) fehlen in Drive)' : 'fertig');
}
