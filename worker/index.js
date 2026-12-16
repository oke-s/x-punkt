// Worker-Einstieg: CORS, JSON, Wartungsmodus, Weiche zwischen Import und normalen Aktionen.
import { handle } from './actions.js';
import { handleImport, isImportAction } from './importer.js';
import { getMeta } from './db.js';

const MAINTENANCE = { ok: false, error: 'maintenance' };
const INVALID = { ok: false, error: 'invalid_input' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const productionDeps = {
  now: () => new Date().toISOString(),
  uuid: () => crypto.randomUUID(),
  sha256Hex: async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
};

export async function handleJson(body, env, deps = productionDeps) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return INVALID;
  if (isImportAction(body.action)) return handleImport(body, env, deps);
  if ((await getMeta(env.DB, 'import_done')) !== '1') return MAINTENANCE;
  return handle(body, env, deps);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    let body;
    try {
      body = JSON.parse(await request.text());
    } catch {
      body = null;
    }
    let result;
    try {
      result = await handleJson(body, env);
    } catch (e) {
      console.error('server_error:', e && e.message); // nie Anfrage-Inhalt loggen
      result = { ok: false, error: 'server_error' };
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  },
};
