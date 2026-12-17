// Einladungs- und Passwort-Links: Route lesen, Link bauen, Text zum Teilen.
const PREFIX = '#/einladung/';

export function inviteFromHash(hash) {
  const h = String(hash || '');
  if (!h.startsWith(PREFIX)) return null;
  try {
    return decodeURIComponent(h.slice(PREFIX.length)) || null;
  } catch {
    return null;
  }
}

export function inviteLink(base, invite) {
  return String(base).split('#')[0] + PREFIX + encodeURIComponent(invite);
}

export function shareText(name, link) {
  return `Hallo ${name}, hier ist dein Link für X-Punkt: ${link}`;
}
