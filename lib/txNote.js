// lib/txNote.js — the person's own note on a transaction (migrations/037).
// The bank description stays untouched (import dedupe keys on it); the note is free text.
'use strict';

const NOTE_MAX = 500;

// undefined -> undefined (field not sent, leave as is); null / blank -> null (clear it);
// anything else -> one line of text, control characters dropped, at most NOTE_MAX chars.
function cleanNote(v) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
  return s === '' ? null : s;
}

module.exports = { cleanNote, NOTE_MAX };
