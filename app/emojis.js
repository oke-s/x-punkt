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
