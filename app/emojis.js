import { escapeHtml, lastEmoji } from './format.js';

// Auswahl fürs Erstellen einer Kategorie. Keine Tiere: die sind für Personen reserviert.
// Jedes Emoji hier muss die Backend-Prüfung (cleanEmoji in backend/logic.js) bestehen – siehe tests/emojis.test.js.
export const EMOJI_GROUPS = [
  {
    label: 'Essen & Trinken',
    emojis: ['🍺', '🍻', '🍷', '🥂', '🍹', '🥃', '☕', '🧋', '🍕', '🍔', '🌭', '🌮', '🍝', '🍣', '🥗', '🍳', '🍰', '🍦', '🍫', '🍿', '🥨'],
  },
  {
    label: 'Sport & Spiel',
    emojis: ['⚽', '🏀', '🏈', '🎾', '🏐', '🏓', '🎳', '⛳', '🥊', '🏋️', '🚴', '🏃', '🧗', '🏊', '⛷️', '🎯', '🎮', '🎲', '♟️', '🃏', '🏆'],
  },
  {
    label: 'Alltag & Dinge',
    emojis: ['⏰', '📱', '💻', '🚗', '🚲', '✈️', '🏠', '🛒', '💸', '🎁', '🎉', '🎤', '🎸', '🎧', '📚', '✏️', '🧹', '🧺', '🪴', '🛋️', '🎬'],
  },
  {
    label: 'Gesichter',
    emojis: ['😂', '🤣', '😅', '😎', '🤓', '🥳', '😴', '🤯', '🤡', '😇', '😈', '🤷', '🙄', '😬', '🤔', '🥴', '💀', '👻', '🤖'],
  },
  {
    label: 'Symbole',
    emojis: ['🔥', '⭐', '💯', '❤️', '💪', '👑', '🎖️', '🚀', '⚡', '🌈', '☀️', '🌙', '💎', '💡', '🧠', '✅', '❌', '⚠️', '🚫'],
  },
];

// Gemeinsame Emoji-Auswahl (Kategorie erstellen und Admin-Seite): Markup und Verdrahtung.
export function emojiPickerHtml() {
  return `<div class="emoji-pick">${EMOJI_GROUPS.map(
    (g) => `<p class="emoji-group">${escapeHtml(g.label)}</p>
    <div class="emoji-grid">${g.emojis.map((e) => `<button type="button" class="emoji" data-emoji="${escapeHtml(e)}" aria-label="${escapeHtml(e)}" aria-pressed="false">${escapeHtml(e)}</button>`).join('')}</div>`
  ).join('')}</div>
  <label class="emoji-own">Anderes Emoji
    <input name="ownEmoji" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="über die Emoji-Tastatur" aria-label="Anderes Emoji">
  </label>`;
}

// Verdrahtet die Auswahl in `root`/`form`; onChange(emoji) bei jeder Änderung. Liefert pick(emoji).
export function bindEmojiPicker(root, form, onChange, initial = '') {
  let emoji = initial;
  const mark = () => root.querySelectorAll('.emoji').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.emoji === emoji)));
  const pick = (e) => { emoji = e; mark(); onChange(emoji); };
  root.querySelectorAll('.emoji').forEach((b) =>
    b.addEventListener('click', () => { form.ownEmoji.value = ''; pick(emoji === b.dataset.emoji ? '' : b.dataset.emoji); })
  );
  form.ownEmoji.addEventListener('input', () => pick(lastEmoji(form.ownEmoji.value)));
  mark();
  return pick;
}
