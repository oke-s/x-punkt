// Beweisbilder: auf dem Gerät verkleinern und einmal geladene Bilder zwischenspeichern.
export const PROOF_CACHE = 'x-punkt-proofs';
const LRU_KEY = 'xp_proofs_lru'; // Beweis-IDs, zuletzt angesehen am Ende
const MAX_SIDE = 1280;
const MAX_CHARS = 700000;

const keyOf = (id) => `proof/${encodeURIComponent(id)}`;

export function base64ToBlob(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function readIndex(storage) {
  try {
    const list = JSON.parse(storage.getItem(LRU_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeIndex(storage, list) {
  try {
    storage.setItem(LRU_KEY, JSON.stringify(list));
  } catch {
    // Speicher voll: Reihenfolge geht verloren, Bilder bleiben trotzdem nutzbar.
  }
}

export function createProofCache({ caches, storage, max = 100 }) {
  // Alle Zugriffe nacheinander: der LRU-Index wird sonst von parallelen Aufrufen überschrieben.
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };
  const touch = (id) => {
    const list = readIndex(storage).filter((x) => x !== id);
    list.push(id);
    writeIndex(storage, list);
    return list;
  };
  return {
    get: (id) => serial(async () => {
      if (!caches) return undefined;
      try {
        const res = await (await caches.open(PROOF_CACHE)).match(keyOf(id));
        if (!res) return undefined;
        touch(id);
        return new Blob([await res.arrayBuffer()], { type: 'image/jpeg' });
      } catch {
        return undefined;
      }
    }),
    put: (id, base64) => serial(async () => {
      if (!caches) return;
      try {
        const cache = await caches.open(PROOF_CACHE);
        await cache.put(keyOf(id), new Response(base64ToBlob(base64), { headers: { 'Content-Type': 'image/jpeg' } }));
        const list = touch(id);
        const evict = list.splice(0, Math.max(0, list.length - max));
        for (const old of evict) await cache.delete(keyOf(old));
        if (evict.length) writeIndex(storage, list);
      } catch {
        // Speicher voll o. ä.: dann eben ohne Zwischenspeicher.
      }
    }),
  };
}

export async function clearProofCache({ caches, storage }) {
  try {
    storage.removeItem(LRU_KEY);
    if (caches) await caches.delete(PROOF_CACHE);
  } catch {
    // nichts zu tun
  }
}

// Foto verkleinern (längste Seite 1280 px) und als JPEG-Base64 (ohne data:-Präfix) liefern.
export async function prepareImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('unreadable');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close();
  for (let q = 0.8; q >= 0.39; q -= 0.1) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
    if (!blob) throw new Error('unreadable');
    const base64 = await blobToBase64(blob);
    if (base64.length <= MAX_CHARS) return base64;
  }
  throw new Error('too_large');
}
