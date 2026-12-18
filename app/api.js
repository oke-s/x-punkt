import { API_URL } from './config.js';
import { clearCache } from './cache.js';
import { clearProofCache } from './proofs.js';

export class ApiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function currentUser() {
  return localStorage.getItem('xp_user');
}

export function isLoggedIn() {
  return Boolean(localStorage.getItem('xp_token'));
}

export function isAdmin() {
  return localStorage.getItem('xp_admin') === '1';
}

function storeAdmin(flag) {
  if (flag) localStorage.setItem('xp_admin', '1');
  else localStorage.removeItem('xp_admin');
}

export function logout() {
  localStorage.removeItem('xp_token');
  localStorage.removeItem('xp_admin');
  localStorage.removeItem('xp_user');
  clearCache(localStorage); // gespeicherte Daten gehören zur Sitzung
  clearProofCache({ caches: globalThis.caches, storage: localStorage });
}

// opts.keepalive: Anfrage überlebt Reload/Schließen der Seite (z. B. „gesehen“ melden).
export async function call(action, params = {}, opts = {}) {
  const token = localStorage.getItem('xp_token') || undefined;
  let res;
  try {
    // text/plain vermeidet den CORS-Preflight (spart eine Anfrage).
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...params, action, token }),
      ...(opts.keepalive ? { keepalive: true } : {}),
    });
    res = await response.json();
  } catch {
    throw new ApiError('network');
  }
  if (!res || !res.ok) {
    const code = (res && res.error) || 'server_error';
    if (code === 'unauthorized') {
      logout();
      window.dispatchEvent(new Event('xp:logout'));
    }
    throw new ApiError(code);
  }
  return res.data;
}

export async function login(username, password) {
  return startSession(await call('login', { username, password }));
}

// Link einlösen: Passwort setzen und – wie beim Login – als diese Person angemeldet sein.
export async function redeemInvite(invite, password) {
  return startSession(await call('redeemInvite', { invite, password }));
}

async function startSession(data) {
  clearCache(localStorage);
  await clearProofCache({ caches: globalThis.caches, storage: localStorage });
  localStorage.setItem('xp_token', data.token);
  localStorage.setItem('xp_user', data.username);
  storeAdmin(data.admin);
  return data;
}

// Einmal pro App-Start im Hintergrund: Admin-Recht vom Server holen. Fehler ändern nichts.
export async function refreshAdmin() {
  try {
    const data = await call('whoami');
    storeAdmin(data.admin);
  } catch {
    // offline o. ä.: gespeicherten Stand behalten
  }
}
