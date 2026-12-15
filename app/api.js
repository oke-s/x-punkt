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

export function logout() {
  localStorage.removeItem('xp_token');
  localStorage.removeItem('xp_user');
  clearCache(localStorage); // gespeicherte Daten gehören zur Sitzung
  clearProofCache({ caches: globalThis.caches, storage: localStorage });
}

export async function call(action, params = {}) {
  const token = localStorage.getItem('xp_token') || undefined;
  let res;
  try {
    // text/plain vermeidet den CORS-Preflight, den Apps Script nicht beantwortet.
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...params, action, token }),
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
  const data = await call('login', { username, password });
  clearCache(localStorage);
  await clearProofCache({ caches: globalThis.caches, storage: localStorage });
  localStorage.setItem('xp_token', data.token);
  localStorage.setItem('xp_user', data.username);
  return data;
}
