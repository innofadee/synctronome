// Synctronome v2 — Local Setlist Manager & Zero-Backend Shareable Link Codec

import { RHYTHM_PATTERNS, SOUND_VOICES } from './audio-engine.js';

const SETLIST_STORAGE_KEY = 'synctronome:setlists:v2';
const VALID_SOUNDS = new Set(SOUND_VOICES.map((v) => v.id));

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeSong(raw = {}) {
  const bpm = Math.max(20, Math.min(300, Math.round(Number(raw.bpm) || 120)));
  const beatsPerBar = Math.max(1, Math.min(12, Math.round(Number(raw.beatsPerBar) || 4)));

  let accents;
  if (Array.isArray(raw.accents)) {
    accents = raw.accents.slice(0, beatsPerBar).map((v) => {
      const n = Number(v);
      return [0, 1, 2, 3].includes(n) ? n : 1;
    });
  } else if (typeof raw.accents === 'string') {
    accents = raw.accents
      .slice(0, beatsPerBar)
      .split('')
      .map((ch) => {
        const n = Number(ch);
        return [0, 1, 2, 3].includes(n) ? n : 1;
      });
  } else {
    accents = Array.from({ length: beatsPerBar }, (_, i) => (i === 0 ? 3 : 1));
  }
  while (accents.length < beatsPerBar) {
    accents.push(accents.length === 0 ? 3 : 1);
  }

  const patternId = RHYTHM_PATTERNS[raw.patternId] ? raw.patternId : 'quarter';
  const sound = VALID_SOUNDS.has(raw.sound) ? raw.sound : 'woodblock';
  const accentPower = Math.max(
    0,
    Math.min(100, Math.round(Number(raw.accentPower ?? 70)))
  );

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : makeId('sg'),
    title: String(raw.title || 'Untitled Song').trim().slice(0, 60) || 'Untitled Song',
    bpm,
    beatsPerBar,
    accents,
    patternId,
    sound,
    accentPower,
  };
}

export function sanitizeSetlist(raw = {}) {
  const songs = Array.isArray(raw.songs) ? raw.songs.map((s) => sanitizeSong(s)) : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : makeId('sl'),
    sourceId: typeof raw.sourceId === 'string' && raw.sourceId ? raw.sourceId : '',
    name: String(raw.name || 'My Setlist').trim().slice(0, 48) || 'My Setlist',
    songs,
  };
}

export function areSetlistsEqual(a, b) {
  if (!a || !b) return false;
  if (String(a.name || '').trim() !== String(b.name || '').trim()) return false;
  const sa = Array.isArray(a.songs) ? a.songs : [];
  const sb = Array.isArray(b.songs) ? b.songs : [];
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i++) {
    const x = sa[i];
    const y = sb[i];
    if (
      x.title !== y.title ||
      x.bpm !== y.bpm ||
      x.beatsPerBar !== y.beatsPerBar ||
      x.patternId !== y.patternId ||
      x.sound !== y.sound ||
      x.accentPower !== y.accentPower ||
      (x.accents || []).join(',') !== (y.accents || []).join(',')
    ) {
      return false;
    }
  }
  return true;
}

export function loadSetlistStore() {
  const fallback = {
    activeSetlistId: null,
    setlists: [
      sanitizeSetlist({
        id: 'sl_default',
        name: 'My Setlist',
        songs: [],
      }),
    ],
  };
  fallback.activeSetlistId = fallback.setlists[0].id;

  try {
    const raw = localStorage.getItem(SETLIST_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const setlists =
      Array.isArray(parsed.setlists) && parsed.setlists.length > 0
        ? parsed.setlists.map(sanitizeSetlist)
        : fallback.setlists;
    const activeExists = setlists.some((s) => s.id === parsed.activeSetlistId);
    return {
      activeSetlistId: activeExists ? parsed.activeSetlistId : setlists[0].id,
      setlists,
    };
  } catch {
    return fallback;
  }
}

export function saveSetlistStore(store) {
  try {
    localStorage.setItem(SETLIST_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

export function createSetlist(name) {
  return sanitizeSetlist({ name: name || 'New Setlist', songs: [] });
}

// UTF-8 safe Base64URL helpers
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url) {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// Compact encoding keeps shared links short enough for messaging apps & QR codes
export function encodeSetlistForUrl(setlist) {
  const clean = sanitizeSetlist(setlist);
  const compact = {
    v: 2,
    n: clean.name,
    s: clean.songs.map((song) => [
      song.title,
      song.bpm,
      song.beatsPerBar,
      song.accents.join(''),
      song.patternId,
      song.sound,
      song.accentPower,
    ]),
  };
  return toBase64Url(JSON.stringify(compact));
}

export function decodeSetlistFromUrl(encoded) {
  try {
    const json = fromBase64Url(encoded);
    const data = JSON.parse(json);
    if (!data || typeof data !== 'object' || !Array.isArray(data.s)) {
      return null;
    }
    const songs = data.s.slice(0, 100).map((row) => {
      if (!Array.isArray(row)) return sanitizeSong({});
      return sanitizeSong({
        title: row[0],
        bpm: row[1],
        beatsPerBar: row[2],
        accents: row[3],
        patternId: row[4],
        sound: row[5],
        accentPower: row[6],
      });
    });
    return sanitizeSetlist({
      id: makeId('sl'),
      name: data.n || 'Shared Setlist',
      songs,
    });
  } catch {
    return null;
  }
}

export function buildSetlistShareUrl(setlist) {
  const encoded = encodeSetlistForUrl(setlist);
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#setlist=${encoded}`;
}

export function exportSetlistJson(setlist) {
  const clean = sanitizeSetlist(setlist);
  return JSON.stringify(
    {
      app: 'Synctronome',
      version: 2,
      setlist: {
        name: clean.name,
        songs: clean.songs.map(({ id: _id, ...rest }) => rest),
      },
    },
    null,
    2
  );
}

export function parseSetlistJson(text) {
  try {
    const data = JSON.parse(text);
    const target = data?.setlist || data;
    if (!target || !Array.isArray(target.songs)) return null;
    return sanitizeSetlist({
      id: makeId('sl'),
      name: target.name || 'Imported Setlist',
      songs: target.songs,
    });
  } catch {
    return null;
  }
}
