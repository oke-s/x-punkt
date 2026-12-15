// Lokaler Zwischenspeicher für Lesedaten: sofort anzeigen, im Hintergrund aktualisieren.
const PREFIX = 'xp_c:';

export function readCache(storage, key) {
  try {
    const raw = storage.getItem(PREFIX + key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function writeCache(storage, key, value) {
  try {
    storage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Speicher voll o. ä.: dann eben ohne Cache.
  }
}

export function clearCache(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(PREFIX)) keys.push(k);
  }
  keys.forEach((k) => storage.removeItem(k));
}

// Zeigt zuerst den gespeicherten Stand (stale: true), holt dann frische Daten,
// speichert sie und zeigt sie (stale: false). isCurrent() === false: nichts mehr anzeigen.
export async function loadWithCache({ storage, key, fetcher, onData, onError, isCurrent = () => true }) {
  const cached = readCache(storage, key);
  const hadCache = cached !== undefined;
  if (hadCache) onData(cached, { stale: true });
  let fresh;
  try {
    fresh = await fetcher();
  } catch (err) {
    if (isCurrent()) onError(err, { hadCache });
    return;
  }
  writeCache(storage, key, fresh);
  if (isCurrent()) onData(fresh, { stale: false });
}
