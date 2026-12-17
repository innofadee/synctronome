import {
  MetronomeEngine,
  RHYTHM_PATTERNS,
  SOUND_VOICES,
  computeAmbientRms,
  detectChirpOnsetCrossCorr,
  computePeakLevel,
  getPatternGridSubdivisions,
} from './audio-engine.js';
import {
  areSetlistsEqual,
  buildSetlistShareUrl,
  createSetlist,
  decodeSetlistFromUrl,
  exportSetlistJson,
  loadSetlistStore,
  parseSetlistJson,
  sanitizeSetlist,
  sanitizeSong,
  saveSetlistStore,
} from './setlist.js';
import {
  BandSyncClient,
  MAX_BT_BATCH_PEERS,
  buildLeaderBtBatchSchedule,
  loadRecentRoomCode,
  normalizeRoomCode,
  saveRecentRoomCode,
} from './band-sync.js';
import { renderQrSvg } from './qr.js';
import {
  BT_QUICK_NAME_PRESETS,
  detectAudioOutputSnapshot,
  isLikelyBluetoothLabel,
} from './audio-device-detect.js';
import {
  applyI18nToDom,
  getActiveLanguage,
  setActiveLanguagePref,
  t,
  tPattern,
  tSound,
  tSoundTag,
} from './i18n.js';

const APP_VERSION = 'v4.3.0';
const RAMP_BAR_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 8];
const STORAGE_KEY = 'synctronome:v2';

const THEME_META_COLORS = {
  amber: '#0d0e12',
  cyan: '#090d14',
  crimson: '#060608',
  mint: '#0b0f0e',
  light: '#f4f5f7',
  'catppuccin-latte': '#e6e9ef',
  'catppuccin-frappe': '#292c3c',
  'catppuccin-macchiato': '#1e2030',
  'catppuccin-mocha': '#181825',
};

const THEME_FLASH_RGB = {
  amber: '245, 158, 11',
  cyan: '56, 189, 248',
  crimson: '239, 68, 68',
  mint: '52, 211, 153',
  light: '234, 88, 12',
  'catppuccin-latte': '136, 57, 239',
  'catppuccin-frappe': '239, 159, 118',
  'catppuccin-macchiato': '138, 173, 244',
  'catppuccin-mocha': '203, 166, 247',
};

const TEMPO_MARKINGS = [
  { max: 40, name: 'Grave' },
  { max: 60, name: 'Largo' },
  { max: 66, name: 'Larghetto' },
  { max: 76, name: 'Adagio' },
  { max: 108, name: 'Andante' },
  { max: 120, name: 'Moderato' },
  { max: 156, name: 'Allegro' },
  { max: 176, name: 'Vivace' },
  { max: 200, name: 'Presto' },
  { max: Infinity, name: 'Prestissimo' },
];

const SOUND_NAME_MAP = Object.fromEntries(SOUND_VOICES.map((v) => [v.id, v.name]));
const QUICK_PATTERNS = new Set(['quarter', 'eighth', 'triplet', 'sixteenth']);

function getTempoMarking(bpm) {
  return TEMPO_MARKINGS.find((t) => bpm <= t.max)?.name || 'Allegro';
}

function normalizeHexColor(hex, fallback = '#a855f7') {
  const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
  return m ? `#${m[1].toLowerCase()}` : fallback;
}

function hexToRgb(hex) {
  const clean = normalizeHexColor(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: (h * 60) % 360, s: s * 100, l: l * 100 };
}

function hslToHex(h, s, l) {
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) { r1 = c; g1 = x; }
  else if (h < 120) { r1 = x; g1 = c; }
  else if (h < 180) { g1 = c; b1 = x; }
  else if (h < 240) { g1 = x; b1 = c; }
  else if (h < 300) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  const toHex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const v = max * 100;
  const s = max === 0 ? 0 : (d / max) * 100;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return { h: h % 360, s, v };
}

function hsvToHex(h, s, v) {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const vn = Math.max(0, Math.min(100, v)) / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = vn - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) { r1 = c; g1 = x; }
  else if (hn < 120) { r1 = x; g1 = c; }
  else if (hn < 180) { g1 = c; b1 = x; }
  else if (hn < 240) { g1 = x; b1 = c; }
  else if (hn < 300) { r1 = x; b1 = c; }
  else { r1 = c; b1 = x; }
  const toHex = (val) => Math.round((val + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

function blendHex(hexA, hexB, weightB) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  const mix = (x, y) => Math.round(x * (1 - w) + y * w).toString(16).padStart(2, '0');
  return `#${mix(a.r, b.r)}${mix(a.g, b.g)}${mix(a.b, b.b)}`;
}

function computeRelativeLuminance(r, g, b) {
  const lin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function buildAutoThemeTokens(accentHex, mode = 'dark') {
  const hex = normalizeHexColor(accentHex);
  const { r, g, b } = hexToRgb(hex);
  const { h, s, l } = rgbToHsl(r, g, b);
  const lum = computeRelativeLuminance(r, g, b);
  const contrast = lum > 0.34 ? '#0b0d12' : '#ffffff';
  const hueTint = hslToHex(h, Math.min(s, 72), 50);
  const accent2 = hslToHex(
    (h + 16) % 360,
    Math.max(40, Math.min(88, s * 0.92)),
    Math.max(30, Math.min(58, l - 10))
  );
  const isLight = mode === 'light';
  const accentBright = isLight
    ? hslToHex(h, Math.max(42, Math.min(92, s)), Math.max(32, Math.min(62, l - 8)))
    : hslToHex(h, Math.max(45, Math.min(92, s * 0.95)), Math.max(52, Math.min(82, l + 11)));

  if (isLight) {
    const bg = blendHex('#f4f6f9', hueTint, 0.04);
    return {
      metaColor: bg,
      flashRgb: `${r}, ${g}, ${b}`,
      vars: {
        '--bg': bg,
        '--surface': '#ffffff',
        '--surface-elevated': blendHex('#ebeef4', hueTint, 0.05),
        '--surface-hover': blendHex('#dfe4ee', hueTint, 0.06),
        '--border': 'rgba(15, 23, 42, 0.09)',
        '--border-strong': 'rgba(15, 23, 42, 0.17)',
        '--text': blendHex('#111827', hueTint, 0.03),
        '--text-muted': blendHex('#4b5563', hueTint, 0.04),
        '--text-dim': blendHex('#8d96a8', hueTint, 0.04),
        '--accent': hex,
        '--accent-2': accent2,
        '--accent-bright': accentBright,
        '--accent-contrast': contrast,
        '--accent-glow': `rgba(${r}, ${g}, ${b}, 0.26)`,
        '--accent-soft': `rgba(${r}, ${g}, ${b}, 0.12)`,
        '--flash-rgb': `${r}, ${g}, ${b}`,
        '--danger': '#dc2626',
        '--danger-glow': 'rgba(220, 38, 38, 0.28)',
        '--success': '#16a34a',
      },
    };
  }

  const bg = blendHex('#0c0e13', hueTint, 0.045);
  return {
    metaColor: bg,
    flashRgb: `${r}, ${g}, ${b}`,
    vars: {
      '--bg': bg,
      '--surface': blendHex('#13161f', hueTint, 0.055),
      '--surface-elevated': blendHex('#1c202c', hueTint, 0.065),
      '--surface-hover': blendHex('#252a39', hueTint, 0.075),
      '--border': 'rgba(255, 255, 255, 0.085)',
      '--border-strong': 'rgba(255, 255, 255, 0.16)',
      '--text': blendHex('#f4f6fa', hueTint, 0.025),
      '--text-muted': blendHex('#9097aa', hueTint, 0.04),
      '--text-dim': blendHex('#5d6478', hueTint, 0.04),
      '--accent': hex,
      '--accent-2': accent2,
      '--accent-bright': accentBright,
      '--accent-contrast': contrast,
      '--accent-glow': `rgba(${r}, ${g}, ${b}, 0.34)`,
      '--accent-soft': `rgba(${r}, ${g}, ${b}, 0.15)`,
      '--flash-rgb': `${r}, ${g}, ${b}`,
      '--danger': '#ef4444',
      '--danger-glow': 'rgba(239, 68, 68, 0.36)',
      '--success': '#22c55e',
    },
  };
}

const CUSTOM_THEME_VAR_KEYS = [
  '--bg',
  '--surface',
  '--surface-elevated',
  '--surface-hover',
  '--border',
  '--border-strong',
  '--text',
  '--text-muted',
  '--text-dim',
  '--accent',
  '--accent-2',
  '--accent-bright',
  '--accent-contrast',
  '--accent-glow',
  '--accent-soft',
  '--flash-rgb',
  '--danger',
  '--danger-glow',
  '--success',
];

function loadState() {
  const defaults = {
    // Always start with clean metronome state on launch
    bpm: 120,
    beatsPerBar: 4,
    accents: [3, 1, 1, 1],
    patternId: 'quarter',
    // Persisted sound & visual preferences
    sound: 'woodblock',
    volume: 85,
    accentPower: 70,
    flashMode: 'off', // 'off' | 'accent' | 'all'
    theme: 'amber',
    customAccent: '#a855f7',
    customThemeMode: 'dark',
    keepAwake: true,
    autoHwLatency: true,
    showStepMeter: true,
    stageRampBars: 0,
    stageCueMode: 'on',
    stageCueVoice: 'male',
    stageCueLang: 'auto',
    stageCueStyle: 'now',
    stageCueDeckHidden: false,
    language: 'auto',
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);

    return {
      ...defaults,
      accents: defaults.accents.slice(),
      sound: SOUND_NAME_MAP[p.sound] ? p.sound : defaults.sound,
      volume: Math.max(0, Math.min(200, Math.round(Number(p.volume ?? defaults.volume)))),
      accentPower: Math.max(
        0,
        Math.min(100, Math.round(Number(p.accentPower ?? defaults.accentPower)))
      ),
      flashMode: ['off', 'accent', 'all'].includes(p.flashMode) ? p.flashMode : defaults.flashMode,
      theme: p.theme === 'custom' || THEME_META_COLORS[p.theme] ? p.theme : defaults.theme,
      customAccent: normalizeHexColor(p.customAccent, defaults.customAccent),
      customThemeMode: p.customThemeMode === 'light' ? 'light' : 'dark',
      keepAwake: p.keepAwake !== false,
      autoHwLatency: p.autoHwLatency !== false,
      showStepMeter: p.showStepMeter !== false,
      stageRampBars: RAMP_BAR_OPTIONS.includes(Number(p.stageRampBars))
        ? Number(p.stageRampBars)
        : p.stageRamp
        ? 1
        : 0,
      stageCueMode:
        p.stageCueMode === 'off'
          ? 'off'
          : 'on',
      stageCueVoice: p.stageCueVoice === 'female' ? 'female' : 'male',
      stageCueLang: ['auto', 'en', 'zh-HK'].includes(p.stageCueLang) ? p.stageCueLang : 'auto',
      stageCueStyle: p.stageCueStyle === 'nextbar' ? 'nextbar' : 'now',
      stageCueDeckHidden: Boolean(p.stageCueDeckHidden),
      language: ['auto', 'en', 'zh-HK'].includes(p.language) ? p.language : 'auto',
    };
  } catch {
    return defaults;
  }
}

function savePreferences(state) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sound: state.sound,
        volume: state.volume,
        accentPower: state.accentPower,
        flashMode: state.flashMode,
        theme: state.theme,
        customAccent: state.customAccent,
        customThemeMode: state.customThemeMode,
        keepAwake: state.keepAwake,
        autoHwLatency: state.autoHwLatency,
        showStepMeter: state.showStepMeter,
        stageRampBars: state.stageRampBars,
        stageCueMode: state.stageCueMode,
        stageCueVoice: state.stageCueVoice,
        stageCueLang: state.stageCueLang || 'auto',
        stageCueStyle: state.stageCueStyle === 'nextbar' ? 'nextbar' : 'now',
        stageCueDeckHidden: Boolean(state.stageCueDeckHidden),
        language: state.language || 'auto',
      })
    );
  } catch {
    // ignore
  }
}

// ============================================================================
// DOM References
// ============================================================================
const appEl = document.getElementById('app');
const flashOverlay = document.getElementById('flashOverlay');
const themeColorMeta = document.getElementById('themeColorMeta');
const brandDot = document.getElementById('brandDot');
const appVersionBadge = document.getElementById('appVersionBadge');
const launchSplash = document.getElementById('launchSplash');
const launchSplashSub = document.getElementById('launchSplashSub');
const creditVersionText = document.getElementById('creditVersionText');
const currentSoundPill = document.getElementById('currentSoundPill');
const beatGrid = document.getElementById('beatGrid');
const stepMeterWrap = document.getElementById('stepMeterWrap');
const stepMeterEl = document.getElementById('stepMeter');
const toggleStepMeterBtn = document.getElementById('toggleStepMeterBtn');
const tempoMarking = document.getElementById('tempoMarking');
const syncStatusBadge = document.getElementById('syncStatusBadge');
const mainMuteBtn = document.getElementById('mainMuteBtn');
const mainMuteLabel = document.getElementById('mainMuteLabel');
const bpmHeroRow = document.getElementById('bpmHeroRow');
const bpmDisplayWrap = document.getElementById('bpmDisplayWrap');
const bpmValue = document.getElementById('bpmValue');
const bpmSlider = document.getElementById('bpmSlider');
const stepButtons = document.querySelectorAll('.step-btn');
const beatsCountEl = document.getElementById('beatsCount');
const beatsDecBtn = document.getElementById('beatsDecBtn');
const beatsIncBtn = document.getElementById('beatsIncBtn');
const currentPatternTag = document.getElementById('currentPatternTag');
const quickRhythmButtons = document.querySelectorAll('#quickRhythmGroup [data-pattern]');
const openRhythmBtn = document.getElementById('openRhythmBtn');
const tapBtn = document.getElementById('tapBtn');
const playBtn = document.getElementById('playBtn');
const playIcon = document.getElementById('playIcon');
const stopIcon = document.getElementById('stopIcon');
const playBtnLabel = document.getElementById('playBtnLabel');

// Stage Mode
const stageLockBtn = document.getElementById('stageLockBtn');
const stageModeEl = document.getElementById('stageMode');
const stageBpmTrigger = document.getElementById('stageBpmTrigger');
const stageMuteBtn = document.getElementById('stageMuteBtn');
const stageMuteLabel = document.getElementById('stageMuteLabel');
const stageBpmValue = document.getElementById('stageBpmValue');
const stageTempoMarking = document.getElementById('stageTempoMarking');
const stageTsValue = document.getElementById('stageTsValue');
const stageSubValue = document.getElementById('stageSubValue');
const stageBeatGrid = document.getElementById('stageBeatGrid');
const stageBeatReadout = document.getElementById('stageBeatReadout');
const stageBeatNum = document.getElementById('stageBeatNum');
const stageExitBtn = document.getElementById('stageExitBtn');
const stageFlashBtn = document.getElementById('stageFlashBtn');
const stageFlashLabel = document.getElementById('stageFlashLabel');
const stageStepMeterWrap = document.getElementById('stageStepMeterWrap');
const stageCueDeckToggleBtn = document.getElementById('stageCueDeckToggleBtn');
const stageToolsToggleBtn = document.getElementById('stageToolsToggleBtn');
const stageSettingsDrawer = document.getElementById('stageSettingsDrawer');
const stageStepMeterEl = document.getElementById('stageStepMeter');
const stageStepMeterBtn = document.getElementById('stageStepMeterBtn');
const stageCueGroupButtons = document.querySelectorAll('#stageCueGroup [data-stage-cue-mode]');
const stageLiveCues = document.getElementById('stageLiveCues');
const stageCueEdgeTab = document.getElementById('stageCueEdgeTab');
const stageCueCloseArrowBtn = document.getElementById('stageCueCloseArrowBtn');
const stageCueStyleButtons = document.querySelectorAll('#stageCueStyleGroup [data-stage-cue-style]');
const stageLiveCueButtons = document.querySelectorAll('#stageLiveCues [data-live-cue]');
const stageCueCountBadges = document.querySelectorAll('#stageLiveCues .stage-cue-pad-count');
const stageRampDecBtn = document.getElementById('stageRampDecBtn');
const stageRampOpenBtn = document.getElementById('stageRampOpenBtn');
const stageRampValueText = document.getElementById('stageRampValueText');
const stageRampIncBtn = document.getElementById('stageRampIncBtn');
const stageSetlistName = document.getElementById('stageSetlistName');
const stageSyncPill = document.getElementById('stageSyncPill');
const mainResyncBtn = document.getElementById('mainResyncBtn');
const stageResyncBtn = document.getElementById('stageResyncBtn');
const stagePagesViewport = document.getElementById('stagePagesViewport');
const stageSongsCols = document.getElementById('stageSongsCols');
const stageSongColWrap1 = document.getElementById('stageSongColWrap1');
const stageSongsCol1 = document.getElementById('stageSongsCol1');
const stageSongColWrap2 = document.getElementById('stageSongColWrap2');
const stageSongsCol2 = document.getElementById('stageSongsCol2');
const stageEmptyState = document.getElementById('stageEmptyState');
const stageEmptyAddBtn = document.getElementById('stageEmptyAddBtn');
const stagePrevSongBtn = document.getElementById('stagePrevSongBtn');
const stageNextSongBtn = document.getElementById('stageNextSongBtn');
const stageSongCounter = document.getElementById('stageSongCounter');

// Active Song Bar
const songBar = document.getElementById('songBar');
const prevSongBtn = document.getElementById('prevSongBtn');
const nextSongBtn = document.getElementById('nextSongBtn');
const saveSongBtn = document.getElementById('saveSongBtn');
const clearSongBtn = document.getElementById('clearSongBtn');
const activeSongTitle = document.getElementById('activeSongTitle');
const activeSongPos = document.getElementById('activeSongPos');

// Topbar Sheet Triggers
const openSettingsBtn = document.getElementById('openSettingsBtn');
const openSetlistBtn = document.getElementById('openSetlistBtn');
const openSyncBtn = document.getElementById('openSyncBtn');
const openSyncCalBtn = document.getElementById('openSyncCalBtn');
const syncNavDot = document.getElementById('syncNavDot');
const syncNavLabel = document.getElementById('syncNavLabel');
const syncBarSub = document.getElementById('syncBarSub');
const syncCalPillLabel = document.getElementById('syncCalPillLabel');

// Settings Sheet
const settingsBackdrop = document.getElementById('settingsBackdrop');
const soundModalBackdrop = document.getElementById('soundModalBackdrop');
const closeSoundModalBtn = document.getElementById('closeSoundModalBtn');
const soundGrid = document.getElementById('soundGrid');
const qrScannerBackdrop = document.getElementById('qrScannerBackdrop');
const closeQrScannerBtn = document.getElementById('closeQrScannerBtn');
const cancelQrScannerBtn = document.getElementById('cancelQrScannerBtn');
const qrScannerVideo = document.getElementById('qrScannerVideo');
const qrScannerStatus = document.getElementById('qrScannerStatus');
const volumeSlider = document.getElementById('volumeSlider');
const volumeValue = document.getElementById('volumeValue');
const volumeReset100Btn = document.getElementById('volumeReset100Btn');
const accentPowerSlider = document.getElementById('accentPowerSlider');
const accentPowerValue = document.getElementById('accentPowerValue');
const flashModeButtons = document.querySelectorAll('#flashModeGroup .segment-btn');
const cueModeButtons = document.querySelectorAll('#cueModeGroup [data-cue-mode]');
const cueLangButtons = document.querySelectorAll('#cueLangGroup [data-cue-lang]');
const cueVoiceButtons = document.querySelectorAll('#cueVoiceGroup [data-cue-voice]');
const previewCueBtn = document.getElementById('previewCueBtn');
const langButtons = document.querySelectorAll('#langGroup [data-lang]');
const themeButtons = document.querySelectorAll('#themeGroup .theme-swatch');
const moreThemesToggleBtn = document.getElementById('moreThemesToggleBtn');
const moreThemesWrap = document.getElementById('moreThemesWrap');
const customSwatchDot = document.getElementById('customSwatchDot');
const customAccentHex = document.getElementById('customAccentHex');
const customThemeModeBtn = document.getElementById('customThemeModeBtn');
const customSpectrumPanel = document.getElementById('customSpectrumPanel');
const spectrumPad = document.getElementById('spectrumPad');
const spectrumPadThumb = document.getElementById('spectrumPadThumb');
const spectrumHueBar = document.getElementById('spectrumHueBar');
const spectrumHueThumb = document.getElementById('spectrumHueThumb');
const wakeLockToggle = document.getElementById('wakeLockToggle');
const easterEggRow = document.getElementById('easterEggRow');
const easterEggToggle = document.getElementById('easterEggToggle');
const creditEasterEggTrigger = document.getElementById('creditEasterEggTrigger');

// Rhythm Sheet
const rhythmBackdrop = document.getElementById('rhythmBackdrop');
const patternGrid = document.getElementById('patternGrid');
const presetButtons = document.querySelectorAll('#presetRow .preset-btn');

// Setlist Sheet
const setlistBackdrop = document.getElementById('setlistBackdrop');
const setlistSelect = document.getElementById('setlistSelect');
const newSetlistBtn = document.getElementById('newSetlistBtn');
const renameSetlistBtn = document.getElementById('renameSetlistBtn');
const deleteSetlistBtn = document.getElementById('deleteSetlistBtn');
const addSongForm = document.getElementById('addSongForm');
const newSongTitleInput = document.getElementById('newSongTitleInput');
const updateSongBanner = document.getElementById('updateSongBanner');
const updateSongName = document.getElementById('updateSongName');
const updateActiveSongBtn = document.getElementById('updateActiveSongBtn');
const songListEl = document.getElementById('songList');
const shareSetlistBtn = document.getElementById('shareSetlistBtn');
const exportSetlistBtn = document.getElementById('exportSetlistBtn');
const importSetlistBtn = document.getElementById('importSetlistBtn');
const importFileInput = document.getElementById('importFileInput');

// Band Sync Sheet
const syncBackdrop = document.getElementById('syncBackdrop');
const syncTitle = document.getElementById('syncTitle');
const syncSheetBody = document.getElementById('syncSheetBody');
const tweetHelperPanel = document.getElementById('tweetHelperPanel');
const helperDisconnectedBox = document.getElementById('helperDisconnectedBox');
const helperRoomCodeBadge = document.getElementById('helperRoomCodeBadge');
const helperNameInput = document.getElementById('helperNameInput');
const helperJoinBtn = document.getElementById('helperJoinBtn');
const helperConnectedBox = document.getElementById('helperConnectedBox');
const helperConnectedCode = document.getElementById('helperConnectedCode');
const helperLeaveBtn = document.getElementById('helperLeaveBtn');
const helperBtWarnBanner = document.getElementById('helperBtWarnBanner');
const helperResetZeroBtn = document.getElementById('helperResetZeroBtn');
const helperDoneCard = document.getElementById('helperDoneCard');
const helperDoneText = document.getElementById('helperDoneText');
const helperDoneLeaveBtn = document.getElementById('helperDoneLeaveBtn');
const helperActionArea = document.getElementById('helperActionArea');
const helperStartListenBtn = document.getElementById('helperStartListenBtn');
const helperDeclineBtn = document.getElementById('helperDeclineBtn');
const helperStatusNote = document.getElementById('helperStatusNote');
const helperExitModeBtn = document.getElementById('helperExitModeBtn');
const syncStepRoom = document.getElementById('syncStepRoom');
const syncStepCalibrate = document.getElementById('syncStepCalibrate');
const syncStep2EmptyHint = document.getElementById('syncStep2EmptyHint');
const offsetSummaryValue = document.getElementById('offsetSummaryValue');
const openAdvancedOffsetBtn = document.getElementById('openAdvancedOffsetBtn');
const syncStepSetlist = document.getElementById('syncStepSetlist');
const syncOpenSetlistBtn = document.getElementById('syncOpenSetlistBtn');
const syncGoStageBtn = document.getElementById('syncGoStageBtn');
const secondaryCalDetails = document.getElementById('secondaryCalDetails');
const secondaryCalToggleBtn = document.getElementById('secondaryCalToggleBtn');
const secondaryCalBody = document.getElementById('secondaryCalBody');
const syncQualityCard = document.getElementById('syncQualityCard');
const syncNameInput = document.getElementById('syncNameInput');
const syncDisconnectedPanel = document.getElementById('syncDisconnectedPanel');
const syncConnectedPanel = document.getElementById('syncConnectedPanel');
const rejoinRoomBanner = document.getElementById('rejoinRoomBanner');
const rejoinRoomCode = document.getElementById('rejoinRoomCode');
const rejoinRoomBtn = document.getElementById('rejoinRoomBtn');
const scanQrJoinBtn = document.getElementById('scanQrJoinBtn');
const syncAlert = document.getElementById('syncAlert');
const createRoomBtn = document.getElementById('createRoomBtn');
const joinRoomForm = document.getElementById('joinRoomForm');
const joinRoomInput = document.getElementById('joinRoomInput');
const roomCodeDisplay = document.getElementById('roomCodeDisplay');
const toggleQrBtn = document.getElementById('toggleQrBtn');
const roomQrCard = document.getElementById('roomQrCard');
const roomQrSvg = document.getElementById('roomQrSvg');
const roomQrCodeText = document.getElementById('roomQrCodeText');
const copyRoomLinkBtn = document.getElementById('copyRoomLinkBtn');
const leaveRoomBtn = document.getElementById('leaveRoomBtn');
const roleBannerText = document.getElementById('roleBannerText');
const resyncNowBtn = document.getElementById('resyncNowBtn');
const claimLeaderBtn = document.getElementById('claimLeaderBtn');
const syncQualityBadge = document.getElementById('syncQualityBadge');
const syncMetricLink = document.getElementById('syncMetricLink');
const syncMetricRtt = document.getElementById('syncMetricRtt');
const syncMetricJitter = document.getElementById('syncMetricJitter');
const syncMetricHw = document.getElementById('syncMetricHw');
const syncRttLabel = document.getElementById('syncRttLabel');
const peerListEl = document.getElementById('peerList');
const pushSetlistRoomBtn = document.getElementById('pushSetlistRoomBtn');
const autoHwLatencyToggle = document.getElementById('autoHwLatencyToggle');
const hwLatencyDesc = document.getElementById('hwLatencyDesc');
const offsetProfileGroup = document.getElementById('offsetProfileGroup');
const deselectProfileBtn = document.getElementById('deselectProfileBtn');
const addOffsetProfileBtn = document.getElementById('addOffsetProfileBtn');
const renameOffsetProfileBtn = document.getElementById('renameOffsetProfileBtn');
const deleteOffsetProfileBtn = document.getElementById('deleteOffsetProfileBtn');
const linkOutputDeviceBtn = document.getElementById('linkOutputDeviceBtn');
const outputDeviceDetectNote = document.getElementById('outputDeviceDetectNote');
const leaderBtReminder = document.getElementById('leaderBtReminder');
const leaderBtReminderText = document.getElementById('leaderBtReminderText');
const leaderBtActionBtn = document.getElementById('leaderBtActionBtn');
const leaderBtDismissBtn = document.getElementById('leaderBtDismissBtn');
const postTweetReminder = document.getElementById('postTweetReminder');
const postTweetReminderText = document.getElementById('postTweetReminderText');
const postTweetActions = document.getElementById('postTweetActions');
const postTweetDismissBtn = document.getElementById('postTweetDismissBtn');
const syncOffsetSlider = document.getElementById('syncOffsetSlider');
const syncOffsetValue = document.getElementById('syncOffsetValue');
const resetOffsetBtn = document.getElementById('resetOffsetBtn');
const offsetNudgeButtons = document.querySelectorAll('#offsetNudgeRow [data-offset-delta]');
const tapCalBtn = document.getElementById('tapCalBtn');
const tapCalTestBtn = document.getElementById('tapCalTestBtn');
const tapCalTestDot = document.getElementById('tapCalTestDot');
const tapCalPanel = document.getElementById('tapCalPanel');
const tapCalStatus = document.getElementById('tapCalStatus');
const tapCalDots = document.getElementById('tapCalDots');
const tapCalLiveEst = document.getElementById('tapCalLiveEst');
const tapCalPad = document.getElementById('tapCalPad');
const tapCalCancelBtn = document.getElementById('tapCalCancelBtn');
const tapCalResult = document.getElementById('tapCalResult');
const btAutoCalCard = document.getElementById('btAutoCalCard');
const btCalModeRow = document.getElementById('btCalModeRow');
const btCalModeButtons = document.querySelectorAll('#btCalModeRow [data-tweet-mode]');
const leaderBtCalAssistCard = document.getElementById('leaderBtCalAssistCard');
const leaderBtCalAssistText = document.getElementById('leaderBtCalAssistText');
const leaderBtCalAssistStartBtn = document.getElementById('leaderBtCalAssistStartBtn');
const leaderBtCalAssistDeclineBtn = document.getElementById('leaderBtCalAssistDeclineBtn');
const btCalGuide = document.getElementById('btCalGuide');
const tweetHelpQrBox = document.getElementById('tweetHelpQrBox');
const tweetHelpRoomCode = document.getElementById('tweetHelpRoomCode');
const tweetHelpCopyLinkBtn = document.getElementById('tweetHelpCopyLinkBtn');
const tweetHelpCloseRoomBtn = document.getElementById('tweetHelpCloseRoomBtn');
const tweetHelpQrSvg = document.getElementById('tweetHelpQrSvg');
const tweetHelpQrHint = document.getElementById('tweetHelpQrHint');
const tweetTargetModalBackdrop = document.getElementById('tweetTargetModalBackdrop');
const closeTweetTargetModalBtn = document.getElementById('closeTweetTargetModalBtn');
const tweetTargetChipList = document.getElementById('tweetTargetChipList');
const tweetTargetCustomRow = document.getElementById('tweetTargetCustomRow');
const tweetTargetCustomInput = document.getElementById('tweetTargetCustomInput');
const tweetTargetPresetList = document.getElementById('tweetTargetPresetList');
const tweetDetectBtBtn = document.getElementById('tweetDetectBtBtn');
const tweetTargetHint = document.getElementById('tweetTargetHint');
const tweetTargetCancelBtn = document.getElementById('tweetTargetCancelBtn');
const tweetTargetStartBtn = document.getElementById('tweetTargetStartBtn');
const btSvgPhoneTitle = document.getElementById('btSvgPhoneTitle');
const btSvgPhoneSub = document.getElementById('btSvgPhoneSub');
const btSvgEarTitle = document.getElementById('btSvgEarTitle');
const btSvgStep1 = document.getElementById('btSvgStep1');
const btSvgStep2 = document.getElementById('btSvgStep2');
const btSvgStep3 = document.getElementById('btSvgStep3');
const btCalPeerRow = document.getElementById('btCalPeerRow');
const btCalPeerSelect = document.getElementById('btCalPeerSelect');
const btAutoCalBtn = document.getElementById('btAutoCalBtn');
const btArmTestBtn = document.getElementById('btArmTestBtn');
const btAutoCalStatus = document.getElementById('btAutoCalStatus');
const btMicTestBtn = document.getElementById('btMicTestBtn');
const btMicMeterWrap = document.getElementById('btMicMeterWrap');
const btMicMeterFill = document.getElementById('btMicMeterFill');
const btMicMeterText = document.getElementById('btMicMeterText');
const btFallbackTapBtn = document.getElementById('btFallbackTapBtn');
const autoBtProfileBanner = document.getElementById('autoBtProfileBanner');
const autoBtProfileText = document.getElementById('autoBtProfileText');
const autoBtProfileCreateBtn = document.getElementById('autoBtProfileCreateBtn');
const autoBtProfileDismissBtn = document.getElementById('autoBtProfileDismissBtn');
const earMatchCard = document.getElementById('earMatchCard');
const earMatchBtn = document.getElementById('earMatchBtn');
const earMatchStatus = document.getElementById('earMatchStatus');
const autoCalCard = document.getElementById('autoCalCard');
const autoCalibrateBtn = document.getElementById('autoCalibrateBtn');
const autoCalibrateStatus = document.getElementById('autoCalibrateStatus');

// Import Modal, TweetSync Guide & Toast
const importModalBackdrop = document.getElementById('importModalBackdrop');
const closeImportModalBtn = document.getElementById('closeImportModalBtn');
const importModalTitle = document.getElementById('importModalTitle');
const importModalDesc = document.getElementById('importModalDesc');
const cancelImportBtn = document.getElementById('cancelImportBtn');
const confirmImportBtn = document.getElementById('confirmImportBtn');
const unsavedModalBackdrop = document.getElementById('unsavedModalBackdrop');
const closeUnsavedModalBtn = document.getElementById('closeUnsavedModalBtn');
const unsavedModalDesc = document.getElementById('unsavedModalDesc');
const unsavedSaveBtn = document.getElementById('unsavedSaveBtn');
const unsavedDiscardBtn = document.getElementById('unsavedDiscardBtn');
const unsavedCancelBtn = document.getElementById('unsavedCancelBtn');
const leaderActionModalBackdrop = document.getElementById('leaderActionModalBackdrop');
const leaderActionBadge = document.getElementById('leaderActionBadge');
const leaderActionCloseBtn = document.getElementById('leaderActionCloseBtn');
const leaderActionModalTitle = document.getElementById('leaderActionModalTitle');
const leaderActionModalDesc = document.getElementById('leaderActionModalDesc');
const leaderActionPrimaryBtn = document.getElementById('leaderActionPrimaryBtn');
const leaderActionSecondaryBtn = document.getElementById('leaderActionSecondaryBtn');
const rampPickerModalBackdrop = document.getElementById('rampPickerModalBackdrop');
const rampPickerCloseBtn = document.getElementById('rampPickerCloseBtn');
const rampPickerList = document.getElementById('rampPickerList');
const rampPickerItems = document.querySelectorAll('#rampPickerList [data-ramp-bars]');
const rampPickerCuePreview = document.getElementById('rampPickerCuePreview');
const rampPickerDoneBtn = document.getElementById('rampPickerDoneBtn');
const tweetSyncHelpBtn = document.getElementById('tweetSyncHelpBtn');
const tweetSyncGuideBackdrop = document.getElementById('tweetSyncGuideBackdrop');
const closeTweetGuideBtn = document.getElementById('closeTweetGuideBtn');
const tweetGuideOpenSyncBtn = document.getElementById('tweetGuideOpenSyncBtn');
const tweetGuideGotItBtn = document.getElementById('tweetGuideGotItBtn');
const syncOffsetGroup = document.getElementById('syncOffsetGroup');
const tapCalCard = document.getElementById('tapCalCard');
const toastEl = document.getElementById('toast');

// ============================================================================
// Runtime State
// ============================================================================
const state = loadState();
let setlistStore = loadSetlistStore();
let activeSongIndex = -1;
let syncedSongTitle = '';
let isStageMode = false;
let wasRenderPlaying = false;
let stageSettingsOpen = false;
let lastStageCol = 1;
let isCalibrating = false;
let detectedOutputLabel = '';
let detectedOutputSinkId = '';
let detectedSpeakerSinkId = '';
let lastAutoMatchedOutputKey = '';
const tapCalState = {
  active: false,
  timerId: null,
  rafId: null,
  lastCountInBeat: -1,
  countInDone: false,
  startPerfMs: 0,
  scheduledCount: 0,
  beatPerfTimes: [],
  tapErrorsMs: [],
  matchedBeatIndices: new Set(),
};
let pendingImportSetlist = null;
let pendingImportReplaceId = '';
let pendingImportSourceId = '';
let pendingUnsavedProceed = null;
let pendingUnsavedCancel = null;
const TWEETSYNC_GUIDE_SEEN_KEY = 'synctronome:tweetSyncGuideSeen';
let setlistSyncDebounceId = null;
const SHEET_BACKDROPS = [settingsBackdrop, rhythmBackdrop, setlistBackdrop, syncBackdrop];
let uiHistoryStack = [];
let committedHistoryDepth = 0;
let historyReconcileScheduled = false;
let ignoringHistoryPopCount = 0;
let isTempMuted = false;
let easterEggUnlocked = false;
let easterEggEnabled = false;
let creditTapCount = 0;
let creditTapResetTimer = null;
const initRgb = hexToRgb(state.customAccent);
let customHsv = rgbToHsv(initRgb.r, initRgb.g, initRgb.b);

let beatBarEls = [];
let stepCellEls = [];
let stageStepCellEls = [];
let isQrVisible = false;
let lastQrRoomCode = '';
let stageBeatBarEls = [];
let countInTimerId = null;
let countInToken = 0;
let countInPadIdx = -1;
let pendingTransitionSongIdx = -1;
let syncCheckTimers = [];
let isEarMatchActive = false;
let tapCalTestTimers = [];
let isTapTestActive = false;
let isTemporarySinkOverride = false;
let leaderTweetMode = 'leader-bt';
let selectedTweetTargetValue = '';
let pendingLeaderBtTarget = null;
let isTweetHelpTempRoom = false;
let isTweetHelpTempRoomConnecting = false;
let lastTweetHelpQrCode = '';
let isTweetHelpHelperMode = false;
let pendingHelperRoomCode = '';
let helperDoneMessage = '';
let isSwitchBtReminderDismissed = false;
let postTweetReminderState = null;
let lastConnectedRoleState = '';
let leaderBtCalPendingTargetId = '';
let leaderBtCalAssistRequest = null;
let dismissedAutoBtProfileKey = '';
const LEADER_BT_CALIBRATED_KEY = 'synctronome:leaderBtCalibrated';
let isLeaderBtCalibrated = false;
try {
  isLeaderBtCalibrated = localStorage.getItem(LEADER_BT_CALIBRATED_KEY) === '1';
} catch {
  isLeaderBtCalibrated = false;
}
function markLeaderBtCalibrated() {
  isLeaderBtCalibrated = true;
  try {
    localStorage.setItem(LEADER_BT_CALIBRATED_KEY, '1');
  } catch {
    // ignore
  }
}
let btCalAbortFn = null;
let btCalAbortReason = '';
let btCalErrorMap = new Map();
let btCalActiveTargetCount = 0;
let qrScannerStream = null;
let qrScannerRafId = null;
let qrScannerToken = 0;
let jsQrLoadPromise = null;
let pulseTimerId = null;
let flashTimerId = null;
let toastTimerId = null;
let wakeLockSentinel = null;
let syncStateThrottleId = null;
let isStartingPlay = false;

function setElHidden(el, hidden) {
  if (!el) return;
  el.toggleAttribute('hidden', Boolean(hidden));
}

function showToast(msg, duration = 2200) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimerId);
  toastTimerId = setTimeout(() => {
    toastEl.hidden = true;
  }, duration);
}

function updateSliderFill(slider) {
  const min = Number(slider.min) || 0;
  const max = Number(slider.max) || 100;
  const val = Number(slider.value);
  const pct = ((val - min) / (max - min)) * 100;
  slider.style.background = `linear-gradient(90deg, var(--accent) 0%, var(--accent) ${pct}%, var(--surface-elevated) ${pct}%)`;
}

function scheduleHistoryReconcile() {
  if (historyReconcileScheduled) return;
  historyReconcileScheduled = true;
  queueMicrotask(() => {
    historyReconcileScheduled = false;
    const targetDepth = uiHistoryStack.length;
    if (targetDepth > committedHistoryDepth) {
      while (committedHistoryDepth < targetDepth) {
        committedHistoryDepth += 1;
        try {
          history.pushState({ syncUiDepth: committedHistoryDepth }, '');
        } catch {
          // ignore
        }
      }
    } else if (targetDepth < committedHistoryDepth) {
      const browserDepth =
        typeof history.state?.syncUiDepth === 'number'
          ? history.state.syncUiDepth
          : committedHistoryDepth;
      const safeSteps = Math.min(
        committedHistoryDepth - targetDepth,
        Math.max(0, browserDepth - targetDepth)
      );
      committedHistoryDepth = targetDepth;
      if (safeSteps > 0) {
        ignoringHistoryPopCount += 1;
        try {
          history.go(-safeSteps);
        } catch {
          ignoringHistoryPopCount = Math.max(0, ignoringHistoryPopCount - 1);
        }
      }
    }
  });
}

function pushUiHistory(layer) {
  uiHistoryStack.push(layer);
  scheduleHistoryReconcile();
}

function popUiHistoryTo(layer) {
  const idx = uiHistoryStack.lastIndexOf(layer);
  if (idx === -1) return;
  uiHistoryStack.length = idx;
  scheduleHistoryReconcile();
}

function openSheet(backdropEl) {
  const alreadyOpen = SHEET_BACKDROPS.some((el) => !el.hidden);
  backdropEl.hidden = false;
  if (!alreadyOpen) {
    pushUiHistory('sheet');
  }
}

function closeAllSheets({ fromHistory = false } = {}) {
  if (tapCalState.active) {
    stopTapCalibration({ cancelled: true });
  }
  stopTapTestSequence();
  if (
    isTweetHelpTempRoom &&
    bandSync.isConnected &&
    bandSync.isLeader &&
    bandSync.peers.size === 0 &&
    !leaderBtCalPendingTargetId &&
    !isCalibrating
  ) {
    isTweetHelpTempRoom = false;
    lastTweetHelpQrCode = '';
    bandSync.leaveRoom();
  }
  SHEET_BACKDROPS.forEach((el) => {
    el.hidden = true;
  });
  if (!fromHistory) {
    popUiHistoryTo('sheet');
  }
}

// ============================================================================
// Wake Lock
// ============================================================================
async function requestWakeLock() {
  if (!state.keepAwake || !('wakeLock' in navigator)) return;
  try {
    if (wakeLockSentinel) return;
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
    });
  } catch {
    // ignore
  }
}

async function releaseWakeLock() {
  if (!wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release();
  } catch {
    // ignore
  }
  wakeLockSentinel = null;
}

// ============================================================================
// Screen Flash & Beat Visual Sync
// ============================================================================
function triggerScreenFlash(accentLevel) {
  if (state.flashMode === 'off' || accentLevel === 0) return;
  if (state.flashMode === 'accent' && accentLevel < 2) return;

  flashOverlay.classList.remove('is-flash-strong', 'is-flash-beat');
  // Force reflow so rapid tempos retrigger cleanly
  void flashOverlay.offsetWidth;
  flashOverlay.classList.add(accentLevel >= 2 ? 'is-flash-strong' : 'is-flash-beat');

  clearTimeout(flashTimerId);
  flashTimerId = setTimeout(() => {
    flashOverlay.classList.remove('is-flash-strong', 'is-flash-beat');
  }, 65);
}

function handleBeatVisual({ beatIndex, isMainBeat, accentLevel, bpm }) {
  beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
  stageBeatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));

  const target = beatBarEls[beatIndex];
  if (target) {
    target.classList.add(isMainBeat ? 'is-active' : 'is-sub-active');
  }
  const stageTarget = stageBeatBarEls[beatIndex];
  if (stageTarget) {
    stageTarget.classList.add(isMainBeat ? 'is-active' : 'is-sub-active');
  }

  if (isMainBeat) {
    stageBeatNum.textContent = String(beatIndex + 1);
    if (typeof bpm === 'number' && engine.activeRamp) {
      state.bpm = bpm;
      bpmValue.textContent = String(bpm);
      stageBpmValue.textContent = String(bpm);
    }
  }

  if (isMainBeat && accentLevel > 0) {
    brandDot.classList.add('is-pulse');
    bpmValue.classList.add('is-tick');
    stageBeatReadout.classList.add('is-pulse');
    triggerScreenFlash(accentLevel);

    clearTimeout(pulseTimerId);
    pulseTimerId = setTimeout(() => {
      brandDot.classList.remove('is-pulse');
      bpmValue.classList.remove('is-tick');
      stageBeatReadout.classList.remove('is-pulse');
    }, 80);
  }
}

function clearStepMeterCells() {
  stepCellEls.forEach((el) => el.classList.remove('is-current', 'is-passed'));
  stageStepCellEls.forEach((el) => el.classList.remove('is-current', 'is-passed'));
}

function handleStepVisual({ totalSteps, globalStep }) {
  const needsRebuild =
    state.showStepMeter &&
    (stepCellEls.length !== totalSteps || stageStepCellEls.length !== totalSteps);
  if (needsRebuild) {
    renderStepMeter();
  }
  if (state.showStepMeter) {
    for (let i = 0; i < stepCellEls.length; i++) {
      stepCellEls[i].classList.toggle('is-current', i === globalStep);
      stepCellEls[i].classList.toggle('is-passed', i < globalStep);
    }
    for (let i = 0; i < stageStepCellEls.length; i++) {
      stageStepCellEls[i].classList.toggle('is-current', i === globalStep);
      stageStepCellEls[i].classList.toggle('is-passed', i < globalStep);
    }
  }
}

function acousticPerfToAudioTime(acousticPerfMs) {
  return engine.perfToAudioTime(acousticPerfMs - engine.getAppliedHardwareLatencyMs());
}

function stopSyncCheckSequence() {
  syncCheckTimers.forEach((id) => clearTimeout(id));
  syncCheckTimers = [];
  isEarMatchActive = false;
  if (!engine.isPlaying) {
    beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
  }
  if (earMatchBtn) {
    earMatchBtn.textContent = t('band.earMatchBtn');
    earMatchBtn.classList.remove('is-active');
  }
}

function stopTapTestSequence() {
  tapCalTestTimers.forEach((id) => clearTimeout(id));
  tapCalTestTimers = [];
  isTapTestActive = false;
  if (tapCalTestDot) tapCalTestDot.classList.remove('is-flash');
  if (!engine.isPlaying) {
    beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
  }
  if (tapCalTestBtn) {
    tapCalTestBtn.textContent = t('band.test4Beats');
    tapCalTestBtn.classList.remove('is-active');
  }
}

async function playTapTestSequence() {
  if (isTapTestActive) {
    stopTapTestSequence();
    return;
  }
  if (tapCalState.active || isCalibrating) return;
  if (engine.isPlaying) {
    showToast(t('play.stopMetronomeFirst'));
    return;
  }
  stopSyncCheckSequence();
  ensureUnmutedForAudioAction();
  engine.unlockAudio();
  const ok = await engine.ensureRunning(160);
  if (!ok) {
    showToast(t('play.audioBlocked'));
    return;
  }

  isTapTestActive = true;
  if (tapCalTestBtn) {
    tapCalTestBtn.textContent = t('band.stopTest');
    tapCalTestBtn.classList.add('is-active');
  }

  // Lead by 560ms so even -450ms Bluetooth offset schedules cleanly in the future
  const basePerfMs = performance.now() + 560;
  const intervalMs = 750;
  const offsetMs = bandSync.latencyOffsetMs;

  for (let i = 0; i < 4; i++) {
    const visualPerfMs = basePerfMs + i * intervalMs;
    const isAccent = i === 0;
    engine.scheduleCalibrationBeat(visualPerfMs + offsetMs, isAccent);
    const delayMs = Math.max(0, visualPerfMs - performance.now());
    const tid = setTimeout(() => {
      if (!isTapTestActive || engine.isPlaying) return;
      if (tapCalTestDot) {
        tapCalTestDot.classList.add('is-flash');
        const offTid = setTimeout(() => tapCalTestDot.classList.remove('is-flash'), 110);
        tapCalTestTimers.push(offTid);
      }
      handleBeatVisual({
        beatIndex: i % state.beatsPerBar,
        isMainBeat: true,
        accentLevel: isAccent ? 3 : 1,
      });
      if (i === 3) {
        const endTid = setTimeout(() => stopTapTestSequence(), 280);
        tapCalTestTimers.push(endTid);
      }
    }, delayMs);
    tapCalTestTimers.push(tid);
  }
}

async function playSyncCheckSequence(
  localPerfTimes,
  label = t('band.playingSyncCheck'),
  { isLoop = false } = {}
) {
  stopSyncCheckSequence();
  ensureUnmutedForAudioAction();
  engine.unlockAudio();
  await engine.ensureRunning(160);
  if (isLoop) {
    isEarMatchActive = true;
    if (earMatchBtn) {
      earMatchBtn.textContent = t('band.stopEarMatch');
      earMatchBtn.classList.add('is-active');
    }
  }
  const now = performance.now();
  const validTimes = localPerfTimes.filter((t) => typeof t === 'number' && t >= now - 40);
  validTimes.forEach((t, idx) => {
    const isAccent = idx % 4 === 0;
    engine.scheduleCalibrationBeat(t, isAccent);
    const delayMs = Math.max(0, t - performance.now());
    const tid = setTimeout(() => {
      if (engine.isPlaying || (isLoop && !isEarMatchActive)) return;
      handleBeatVisual({
        beatIndex: idx % state.beatsPerBar,
        isMainBeat: true,
        accentLevel: isAccent ? 3 : 1,
      });
      if (idx === validTimes.length - 1) {
        const endTid = setTimeout(() => {
          if (!engine.isPlaying) {
            beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
          }
          if (isLoop) {
            isEarMatchActive = false;
            if (earMatchBtn) {
              earMatchBtn.textContent = t('band.earMatchBtn');
              earMatchBtn.classList.remove('is-active');
            }
          }
        }, 260);
        syncCheckTimers.push(endTid);
      }
    }, delayMs);
    syncCheckTimers.push(tid);
  });
  showToast(label, 2600);
}

function handleAudioStateChange(audioState) {
  if (
    (audioState === 'suspended' || audioState === 'interrupted') &&
    (isCalibrating || leaderBtCalPendingTargetId)
  ) {
    showToast(t('band.airpodsPausedWarn'), 4200);
  }
  if (
    audioState === 'running' &&
    bandSync.isConnected &&
    !bandSync.isLeader &&
    bandSync.isLeaderPlaying &&
    bandSync.activeTransport
  ) {
    const anchor = bandSync.transportToLocalAnchor(bandSync.activeTransport);
    if (anchor) {
      const targetAudioTime = acousticPerfToAudioTime(anchor.localPerfMs);
      if (!engine.isPlaying) {
        engine.startAt(targetAudioTime, anchor.anchorBeat, anchor.anchorBeat);
      } else {
        engine.syncPhase(targetAudioTime, anchor.anchorBeat);
      }
    }
  }
  renderPlayState();
  renderSyncUI(bandSync.getSnapshot());
}

let previewCueToken = 0;

let liveCueQueueTimerId = null;

function clearLiveCueQueueVisuals() {
  if (liveCueQueueTimerId !== null) {
    clearTimeout(liveCueQueueTimerId);
    liveCueQueueTimerId = null;
  }
  if (stageLiveCueButtons && stageLiveCueButtons.length > 0) {
    stageLiveCueButtons.forEach((btn) => btn.classList.remove('is-queued'));
  }
}

function stopVerbalCues() {
  previewCueToken += 1;
  clearLiveCueQueueVisuals();
}

function handleTempoTransitionEvent({ phase, startBpm, targetBpm, totalBeats = 0, meta }) {
  if (phase === 'started') {
    pendingTransitionSongIdx = -1;
    if (meta && typeof meta.songIdx === 'number' && !meta.fromRemote) {
      const sl = getActiveSetlist();
      const song = sl?.songs?.[meta.songIdx];
      if (song) {
        activeSongIndex = meta.songIdx;
        syncedSongTitle = '';
        state.beatsPerBar = song.beatsPerBar;
        state.accents = song.accents.slice();
        state.patternId = song.patternId;
        state.sound = song.sound;
        state.accentPower = song.accentPower;
      }
    } else if (meta?.fromRemote && meta.remoteState) {
      applyRemoteSyncState(meta.remoteState);
    }
    state.bpm = Math.round(startBpm);
    renderBeatsCount();
    renderPattern();
    renderSound();
    renderVolumeAndPower();
    renderSongBar();
    renderSetlistUI();
    if (isStageMode) {
      updateStageActivePad({ scroll: true });
      if (stageTempoMarking) {
        stageTempoMarking.textContent = t('stage.rampProgress', { bpm: targetBpm });
        stageTempoMarking.classList.add('is-ramping');
      }
    }
  } else if (phase === 'completed') {
    pendingTransitionSongIdx = -1;
    state.bpm = Math.round(targetBpm);
    if (stageTempoMarking) stageTempoMarking.classList.remove('is-ramping');
    renderBpm();
    renderSongBar();
    if (isStageMode) {
      updateStageActivePad({ scroll: false });
    }
    if (bandSync.isLeader && !meta?.fromRemote) {
      emitLeaderStateNow();
    }
  }
}

const engine = new MetronomeEngine({
  onBeat: handleBeatVisual,
  onStep: handleStepVisual,
  onAudioStateChange: handleAudioStateChange,
  onTempoTransition: handleTempoTransitionEvent,
});

// ============================================================================
// Band Sync Client
// ============================================================================
function getCurrentSyncStateSnapshot() {
  const sl = getActiveSetlist();
  const currentSong = activeSongIndex >= 0 ? sl?.songs[activeSongIndex] : null;
  return {
    bpm: state.bpm,
    beatsPerBar: state.beatsPerBar,
    accents: state.accents.slice(),
    patternId: state.patternId,
    songTitle: currentSong ? currentSong.title : '',
    songIndex: currentSong ? activeSongIndex : -1,
    stageMode: isStageMode,
  };
}

let lastRemoteStageMode = null;

function applyRemoteSyncState(remote) {
  if (!remote || typeof remote !== 'object') return false;
  let bpmChanged = false;
  let barBeatsChanged = false;
  let accentsChanged = false;
  let patternChanged = false;
  let songChanged = false;

  if (typeof remote.bpm === 'number') {
    const nextBpm = Math.max(20, Math.min(300, Math.round(remote.bpm)));
    if (nextBpm !== state.bpm) {
      state.bpm = nextBpm;
      bpmChanged = true;
    }
  }
  if (typeof remote.beatsPerBar === 'number') {
    const nextBeats = Math.max(1, Math.min(12, Math.round(remote.beatsPerBar)));
    if (nextBeats !== state.beatsPerBar) {
      state.beatsPerBar = nextBeats;
      barBeatsChanged = true;
    }
  }
  if (Array.isArray(remote.accents)) {
    const nextAccents = remote.accents
      .slice(0, state.beatsPerBar)
      .map((v) => ([0, 1, 2, 3].includes(v) ? v : 1));
    while (nextAccents.length < state.beatsPerBar) nextAccents.push(1);
    if (
      nextAccents.length !== state.accents.length ||
      nextAccents.some((v, i) => v !== state.accents[i])
    ) {
      state.accents = nextAccents;
      accentsChanged = true;
    }
  }
  if (remote.patternId && RHYTHM_PATTERNS[remote.patternId]) {
    if (remote.patternId !== state.patternId) {
      state.patternId = remote.patternId;
      patternChanged = true;
    }
  }
  if (typeof remote.songTitle === 'string' && remote.songTitle !== syncedSongTitle) {
    syncedSongTitle = remote.songTitle;
    songChanged = true;
  }

  if (typeof remote.songIndex === 'number' && isFollowerLocked()) {
    const sl = getActiveSetlist();
    const idx = remote.songIndex;
    const valid =
      sl && idx >= 0 && idx < sl.songs.length && sl.songs[idx].title === remote.songTitle;
    const nextIdx = valid ? idx : -1;
    if (nextIdx !== activeSongIndex) {
      activeSongIndex = nextIdx;
      songChanged = true;
      if (isStageMode) updateStageActivePad({ scroll: true });
    }
  }
  if (typeof remote.stageMode === 'boolean' && isFollowerLocked()) {
    // Follow the leader only when the leader's stage state changes (or on first sync)
    if (remote.stageMode !== lastRemoteStageMode) {
      lastRemoteStageMode = remote.stageMode;
      if (remote.stageMode && !isStageMode) {
        enterStageMode({ bypassUnsavedGuard: true });
      } else if (!remote.stageMode && isStageMode) {
        exitStageMode();
      }
    }
  }

  if (bpmChanged || barBeatsChanged || accentsChanged || patternChanged) {
    syncEngineWithState();
  }
  if (bpmChanged) renderBpm();
  if (barBeatsChanged || accentsChanged) renderBeatsCount();
  if (patternChanged) renderPattern();
  if (songChanged) renderSongBar();
  return bpmChanged || barBeatsChanged;
}

const bandSync = new BandSyncClient({
  getLocalStateSnapshot: getCurrentSyncStateSnapshot,
  getLocalSetlistSnapshot: () => {
    const sl = getActiveSetlist();
    if (!sl || !Array.isArray(sl.songs) || sl.songs.length === 0) return null;
    return {
      id: sl.id,
      name: sl.name,
      songs: sl.songs,
    };
  },
  getLiveTransportAnchor: () => {
    if (!engine.isPlaying) return null;
    const anchor = engine.getNextBeatAnchor();
    return {
      anchorMasterMs:
        anchor.perfMs + engine.getAppliedHardwareLatencyMs() - bandSync.latencyOffsetMs,
      anchorBeat: anchor.absoluteBeat,
    };
  },
  onStatusChange: (snap) => {
    if (snap.status !== 'connected' || snap.isLeader) lastRemoteStageMode = null;
    engine.setRoomKeepAlive(snap.status === 'connected' && !snap.isLeader);
    if (snap.status === 'connected' && !snap.isLeader && engine.audioCtx) {
      engine.preloadVoiceCues();
    }
    const nextRoleState =
      snap.status === 'connected' && !isTweetHelpHelperMode && !isTweetHelpTempRoom
        ? snap.isLeader
          ? 'leader'
          : snap.hasActiveLeader
          ? 'follower'
          : lastConnectedRoleState
        : '';
    if (nextRoleState !== lastConnectedRoleState) {
      const prevRoleState = lastConnectedRoleState;
      lastConnectedRoleState = nextRoleState;
      const isRoleSwitchMode =
        postTweetReminderState?.mode === 'role-switch-leader' ||
        postTweetReminderState?.mode === 'role-switch-follower';
      if (nextRoleState) {
        isSwitchBtReminderDismissed = false;
        const savedBt =
          (snap.offsetProfiles || []).find((p) => p.calibrated && p.offsetMs !== 0) ||
          (snap.offsetProfiles || []).find((p) => p.offsetMs !== 0) ||
          null;
        const switchedBetweenRoles =
          (nextRoleState === 'leader' && prevRoleState === 'follower') ||
          (nextRoleState === 'follower' && prevRoleState === 'leader');
        if (switchedBetweenRoles) {
          if (snap.activeOffsetProfile && snap.latencyOffsetMs !== 0) {
            const sign = snap.latencyOffsetMs > 0 ? '+' : '';
            const isNowLeader = nextRoleState === 'leader';
            postTweetReminderState = {
              role: isNowLeader ? 'role-switch-leader' : 'role-switch-follower',
              mode: isNowLeader ? 'role-switch-leader' : 'role-switch-follower',
              offsetMs: snap.latencyOffsetMs,
              profileName: snap.activeOffsetProfile.name,
            };
            const toastParams = {
              name: snap.activeOffsetProfile.name,
              sign,
              ms: snap.latencyOffsetMs,
            };
            showToast(
              isNowLeader
                ? t('toast.roleLeaderUsingProfile', toastParams)
                : t('toast.roleFollowerUsingProfile', toastParams),
              3400
            );
          } else {
            if (isRoleSwitchMode) postTweetReminderState = null;
            if (!snap.activeOffsetProfile && snap.latencyOffsetMs === 0 && savedBt) {
              showToast(
                nextRoleState === 'leader'
                  ? t('toast.roleLeaderUsingZero', { name: savedBt.name })
                  : t('toast.roleFollowerUsingZero', { name: savedBt.name }),
                3200
              );
            }
          }
        } else {
          if (isRoleSwitchMode) postTweetReminderState = null;
          if (!snap.activeOffsetProfile && snap.latencyOffsetMs === 0) {
            if (savedBt) {
              showToast(
                nextRoleState === 'leader'
                  ? t('toast.leaderJoinedSavedBt', { name: savedBt.name })
                  : t('toast.roleFollowerUsingZero', { name: savedBt.name }),
                3200
              );
            } else if (nextRoleState === 'follower' && prevRoleState === '' && snap.selfTweetSync?.status !== 'synced') {
              showToast(t('toast.joinUncalibratedHint'), 3200);
            }
          }
        }
      } else if (isRoleSwitchMode) {
        postTweetReminderState = null;
      }
    }
    renderSyncUI(snap);
  },
  onRemoteState: (remoteState) => applyRemoteSyncState(remoteState),
  onRemoteStart: async ({ localPerfStart, anchorBeat, state: remoteState }) => {
    if (tapCalState.active) stopTapCalibration({ cancelled: true });
    if (remoteState) applyRemoteSyncState(remoteState);
    syncEngineWithState();
    if (remoteState?.countFirstBar) {
      await engine.preloadVoiceCues();
      engine.armCountOverlay(state.beatsPerBar, {
        leadWord: remoteState.countFirstBarWord || null,
      });
    }
    const targetAudioTime = acousticPerfToAudioTime(localPerfStart);
    engine.startAt(targetAudioTime, anchorBeat || 0, anchorBeat || 0);
    requestWakeLock();
    renderPlayState();
    renderSyncUI(bandSync.getSnapshot());
  },
  onPhaseSync: ({ localPerfMs, anchorBeat, state: remoteState }) => {
    const timingChanged = remoteState ? applyRemoteSyncState(remoteState) : false;
    syncEngineWithState();
    const targetAudioTime = acousticPerfToAudioTime(localPerfMs);
    if (!engine.isPlaying) {
      if (tapCalState.active) stopTapCalibration({ cancelled: true });
      engine.startAt(targetAudioTime, anchorBeat || 0, anchorBeat || 0);
      requestWakeLock();
      renderPlayState();
    } else if (timingChanged) {
      engine.reanchorRunning(targetAudioTime, anchorBeat || 0);
    } else {
      const errMs = engine.syncPhase(targetAudioTime, anchorBeat || 0);
      bandSync.setLastPhaseErrorMs(errMs);
    }
  },
  onRemoteRamp: async ({ localPerfStart, startAbsBeat, startBpm, targetBpm, totalBeats, state: remoteState }) => {
    if (tapCalState.active) stopTapCalibration({ cancelled: true });
    const wantVoiceCues =
      remoteState?.voiceCueMode ? remoteState.voiceCueMode !== 'off' : state.stageCueMode !== 'off';
    if (wantVoiceCues) {
      await engine.preloadVoiceCues();
    }
    const startAudioTime = acousticPerfToAudioTime(localPerfStart);
    if (!engine.isPlaying) {
      if (remoteState) applyRemoteSyncState(remoteState);
      syncEngineWithState();
      engine.startAt(startAudioTime, startAbsBeat, startAbsBeat);
      requestWakeLock();
      renderPlayState();
      return;
    }
    const rampBeatsPerBar = remoteState?.beatsPerBar || state.beatsPerBar;
    engine.queueBarTransition({
      startAudioTime,
      startAbsBeat,
      startBpm,
      bpm: targetBpm,
      beatsPerBar: rampBeatsPerBar,
      totalBeats,
      accents: remoteState?.accents || state.accents,
      patternId: remoteState?.patternId || state.patternId,
      sound: remoteState?.sound || state.sound,
      forceVoiceCues: wantVoiceCues,
      meta: { fromRemote: true, remoteState },
    });
  },
  onRemoteLiveCue: async ({ kind, clipKey, localPerfMs, targetAbsBeat, totalBeats, easterEgg = false }) => {
    engine.unlockAudio();
    await engine.ensureRunning(220);
    if (kind !== 'clip' || !easterEgg) {
      await engine.preloadVoiceCues();
    }
    if (kind === 'count') {
      engine.armCountOverlay(totalBeats || state.beatsPerBar, {
        targetAbsBeat,
        leadWord: clipKey || null,
      });
    } else if (kind === 'standalone-count') {
      playStandaloneLiveCount(
        totalBeats || state.beatsPerBar,
        acousticPerfToAudioTime(localPerfMs),
        clipKey || null
      );
    } else if (kind === 'clip' && clipKey) {
      engine.playImmediateVoiceCue(clipKey, acousticPerfToAudioTime(localPerfMs), {
        easterEgg: Boolean(easterEgg),
      });
    }
  },
  onOffsetChange: (newOffsetMs) => {
    engine.setLatencyOffsetMs(newOffsetMs);
    applySinkForActiveProfile();
    if (bandSync.isLeader && engine.isPlaying && bandSync.activeTransport?.isPlaying) {
      const targetAudioTime = acousticPerfToAudioTime(
        bandSync.activeTransport.anchorMasterMs + newOffsetMs
      );
      engine.syncPhase(targetAudioTime, bandSync.activeTransport.anchorBeat || 0);
    }
  },
  onRemoteStop: () => {
    engine.stop();
    stopVerbalCues();
    releaseWakeLock();
    renderPlayState();
    renderSyncUI(bandSync.getSnapshot());
  },
  onRemoteSetlist: ({ setlist, fromName, viaWelcome = false }) => {
    const clean = sanitizeSetlist(setlist);
    const incomingId = typeof setlist?.id === 'string' ? setlist.id : '';
    const normName = clean.name.trim().toLowerCase();
    const existing = setlistStore.setlists.find(
      (s) =>
        (incomingId && (s.sourceId === incomingId || s.id === incomingId)) ||
        s.name.trim().toLowerCase() === normName
    );

    if (existing && areSetlistsEqual(existing, clean)) {
      // Already identical to Leader's master copy — select it silently if needed
      if (setlistStore.activeSetlistId !== existing.id) {
        setlistStore.activeSetlistId = existing.id;
        saveSetlistStore(setlistStore);
        renderSetlistUI();
        renderSongBar();
      }
      return;
    }

    const songCountLabel = t('import.songCount', {
      n: clean.songs.length,
      s: clean.songs.length === 1 ? '' : 's',
    });
    if (existing) {
      openImportModal(
        clean,
        t('import.syncTitle', { name: fromName }),
        t('import.syncDesc', { title: clean.name, count: songCountLabel }),
        {
          replaceId: existing.id,
          sourceId: incomingId || existing.sourceId || existing.id,
          confirmLabel: t('import.syncConfirm'),
          cancelLabel: t('import.keepMine'),
        }
      );
    } else {
      openImportModal(
        clean,
        viaWelcome ? t('import.welcomeTitle', { name: fromName }) : t('import.fromTitle', { name: fromName }),
        t('import.newDesc', { title: clean.name, count: songCountLabel }),
        {
          sourceId: incomingId,
          confirmLabel: t('import.confirm'),
          cancelLabel: t('band.cancel'),
        }
      );
    }
  },
  onCalibrationRequest: async ({ masterTimes }) => {
    ensureUnmutedForAudioAction();
    engine.unlockAudio();
    await engine.ensureRunning(150);
    const leaderOffsetMs = bandSync.latencyOffsetMs;
    masterTimes.forEach((t) => {
      if (typeof t === 'number') engine.scheduleCalibrationChirp(t + leaderOffsetMs);
    });
    showToast(t('band.playingTweetsToast'), 2500);
  },
  onBtCalChirps: async ({ localPerfTimes, mode = 'bt' }) => {
    engine.unlockAudio();
    const running = await engine.ensureRunning(500);
    if (!running) {
      bandSync.sendBtCalibrationError('audio-suspended');
      if (btAutoCalStatus) {
        btAutoCalStatus.dataset.calibrated = '0';
        btAutoCalStatus.textContent = t('band.audioSuspendedFollowerDesc');
      }
      showToast(t('band.audioSuspendedFollowerToast'), 3500);
      return;
    }
    ensureUnmutedForAudioAction();
    const valid = localPerfTimes.filter((t) => typeof t === 'number');
    if (valid.length > 0) {
      if (mode !== 'speaker') {
        // Keep Bluetooth A2DP amplifier awake immediately upon receipt through final chirp
        const now = performance.now();
        const wakeStart = Math.min(now + 20, valid[0] - 500);
        const spanSec = Math.max(1.5, (valid[valid.length - 1] - wakeStart) / 1000 + 0.75);
        engine.scheduleCalibrationWakeup(wakeStart, spanSec);
      }
      valid.forEach((t) => engine.scheduleCalibrationChirp(t));
    }
    showToast(
      mode === 'speaker' ? t('band.playingSpkTweets') : t('band.playingBtTweets'),
      3200
    );
  },
  onBtCalResult: ({ offsetMs, matchedCount, spreadMs, fromName, mode = 'bt' }) => {
    const snapBefore = bandSync.getSnapshot();
    const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
    if (mode === 'speaker') {
      bandSync.setOffsetProfile('');
      bandSync.setLatencyOffsetMs(offsetMs);
    } else {
      const matched = btDetected
        ? bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId)
        : null;
      const targetProf = matched || snapBefore.activeOffsetProfile;
      if (targetProf) {
        bandSync.upsertAutoBtProfile({
          profileId: targetProf.id,
          name: targetProf.name,
          offsetMs,
          deviceHint: btDetected ? detectedOutputLabel : '',
          sinkId: btDetected ? detectedOutputSinkId : '',
          calibrated: true,
        });
      } else {
        bandSync.upsertAutoBtProfile({
          name: btDetected ? detectedOutputLabel : 'Bluetooth',
          offsetMs,
          deviceHint: btDetected ? detectedOutputLabel : '',
          sinkId: btDetected ? detectedOutputSinkId : '',
          calibrated: true,
        });
      }
      markLeaderBtCalibrated();
    }
    bandSync.setTweetSyncStatus({
      status: 'synced',
      offsetMs,
      mode: mode === 'speaker' ? 'speaker' : 'bt',
    });
    const snapAfter = bandSync.getSnapshot();
    const activeProfileName = snapAfter.activeOffsetProfile?.name || t('band.directZeroLabel');
    postTweetReminderState = {
      role: 'follower',
      mode: mode === 'speaker' ? 'speaker' : 'bt',
      offsetMs,
      profileName: activeProfileName,
    };
    renderPostTweetReminder(snapAfter);
    const sign = offsetMs > 0 ? '+' : '';
    const modeLabel = mode === 'speaker' ? t('band.modeSpeaker') : t('band.modeBt');
    const summaryText = t('band.tweetByResult', {
      mode: modeLabel,
      from: fromName,
      sign,
      ms: offsetMs,
      matched: matchedCount,
      spread: spreadMs,
    });
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '1';
      btAutoCalStatus.textContent = isTweetHelpTempRoom ? '' : summaryText;
    }
    if (mode === 'speaker' && autoCalibrateStatus) {
      autoCalibrateStatus.dataset.calibrated = '1';
      autoCalibrateStatus.textContent = summaryText;
    }
    showToast(
      t('band.calibratedByToast', {
        mode: modeLabel,
        from: fromName,
        sign,
        ms: offsetMs,
      }),
      3200
    );
  },
  onBtCalError: ({ reason, fromPeerId, fromName }) => {
    if (reason === 'audio-suspended') {
      if (fromPeerId) btCalErrorMap.set(fromPeerId, t('band.audioSuspendedShort'));
      if (btCalActiveTargetCount <= 1) {
        btCalAbortReason = t('band.peerAudioSuspended', { name: fromName });
        if (btCalAbortFn) btCalAbortFn();
      }
    }
  },
  onLeaderBtCalReq: ({ fromPeerId, fromName, targetName = '' }) => {
    if (!bandSync.isConnected || bandSync.isLeader) return;
    helperDoneMessage = '';
    leaderBtCalAssistRequest = { fromPeerId, fromName, targetName };
    renderSyncUI(bandSync.getSnapshot());
    if (syncBackdrop?.hidden) {
      showToast(t('band.leaderBtAssistToast', { name: fromName }), 3500);
    }
  },
  onLeaderBtCalCancel: () => {
    if (!leaderBtCalAssistRequest) return;
    leaderBtCalAssistRequest = null;
    if (isTweetHelpHelperMode) {
      showToast(t('helper.hostCancelledToast'), 3200);
    }
    renderSyncUI(bandSync.getSnapshot());
  },
  onLeaderBtCalChirps: async ({ localPerfTimes, fromPeerId, fromName }) => {
    if (!bandSync.isConnected || !bandSync.isLeader) return;
    if (leaderBtCalPendingTargetId && fromPeerId !== leaderBtCalPendingTargetId) return;
    ensureUnmutedForAudioAction();
    engine.unlockAudio();
    const running = await engine.ensureRunning(500);
    if (!running) {
      showToast(t('play.audioBlocked'), 3200);
      return;
    }
    const valid = localPerfTimes.filter((t) => typeof t === 'number');
    if (valid.length > 0) {
      const now = performance.now();
      const wakeStart = Math.min(now + 20, valid[0] - 500);
      const spanSec = Math.max(1.8, (valid[valid.length - 1] - wakeStart) / 1000 + 0.85);
      engine.scheduleCalibrationWakeup(wakeStart, spanSec);
      valid.forEach((t) => engine.scheduleCalibrationChirp(t));
    }
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '0';
      btAutoCalStatus.textContent = t('band.leaderBtPlayingDesc', { name: fromName });
    }
  },
  onLeaderBtCalResult: async ({ offsetMs, matchedCount, spreadMs }) => {
    leaderBtCalPendingTargetId = '';
    const snapBefore = bandSync.getSnapshot();
    const lockedTarget =
      pendingLeaderBtTarget || resolveSelectedTweetTarget(snapBefore, { allowFallback: true });
    pendingLeaderBtTarget = null;

    await refreshAudioOutputDetection({ autoSwitch: false });
    const activeBefore = snapBefore.activeOffsetProfile;
    const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
    const btHint = btDetected ? detectedOutputLabel : '';
    const btSink = btDetected ? detectedOutputSinkId : '';
    if (detectedOutputLabel) {
      lastAutoMatchedOutputKey = `${detectedOutputSinkId}::${detectedOutputLabel}`;
    }

    let result;
    if (lockedTarget?.profileId) {
      result = bandSync.upsertAutoBtProfile({
        profileId: lockedTarget.profileId,
        name: lockedTarget.name || '',
        offsetMs,
        deviceHint: btHint || lockedTarget.deviceHint || '',
        sinkId: btSink || lockedTarget.sinkId || '',
        calibrated: true,
      });
    } else if (lockedTarget?.name) {
      result = bandSync.upsertAutoBtProfile({
        name: lockedTarget.name,
        offsetMs,
        deviceHint: btHint || lockedTarget.deviceHint || '',
        sinkId: btSink || lockedTarget.sinkId || '',
        calibrated: true,
      });
    } else if (btDetected) {
      result = bandSync.upsertAutoBtProfile({
        name: detectedOutputLabel,
        offsetMs,
        deviceHint: detectedOutputLabel,
        sinkId: detectedOutputSinkId,
        calibrated: true,
      });
    } else if (activeBefore) {
      result = bandSync.upsertAutoBtProfile({
        profileId: activeBefore.id,
        name: activeBefore.name,
        offsetMs,
        calibrated: true,
      });
    } else {
      result = bandSync.upsertAutoBtProfile({
        name: 'Bluetooth',
        offsetMs,
        calibrated: true,
      });
    }

    if (result?.profile?.id) {
      selectedTweetTargetValue = result.profile.id;
    }

    markLeaderBtCalibrated();
    bandSync.setTweetSyncStatus({
      status: 'synced',
      offsetMs,
      mode: 'bt',
    });

    const profileName = result?.profile?.name || 'Bluetooth';
    const sign = offsetMs > 0 ? '+' : '';
    const msgKey = result?.created ? 'band.leaderBtResultCreated' : 'band.leaderBtResultUpdated';
    const summaryText = t(msgKey, {
      name: profileName,
      sign,
      ms: offsetMs,
      matched: matchedCount,
      spread: spreadMs,
    });
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '1';
      btAutoCalStatus.textContent = isTweetHelpTempRoom ? '' : summaryText;
    }

    postTweetReminderState = {
      role: 'leader',
      mode: 'leader-bt',
      offsetMs,
      matchedCount,
      spreadMs,
      profileName,
      canSaveNamedProfile: false,
    };

    showToast(summaryText, 3600);
    renderSyncUI(bandSync.getSnapshot());
  },
  onLeaderBtCalError: ({ reason, fromPeerId, fromName }) => {
    if (leaderBtCalPendingTargetId && fromPeerId && fromPeerId !== leaderBtCalPendingTargetId) {
      return;
    }
    leaderBtCalPendingTargetId = '';
    const msg =
      reason === 'declined'
        ? t('band.leaderBtAssistDeclined', { name: fromName })
        : t('band.leaderBtAssistFailed', { name: fromName, reason: reason || 'error' });
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '0';
      btAutoCalStatus.textContent = msg;
    }
    showToast(msg, 3400);
    renderSyncUI(bandSync.getSnapshot());
  },
  onSyncCheck: ({ localPerfTimes, loop }) => {
    if (engine.isPlaying || tapCalState.active || isCalibrating) return;
    playSyncCheckSequence(
      localPerfTimes,
      loop ? t('band.earMatchRunningToast') : t('band.syncCheckToast'),
      { isLoop: Boolean(loop) }
    );
  },
  onSyncCheckStop: () => {
    stopSyncCheckSequence();
  },
  onOfferRoomDelay: async ({ name, offsetMs, mode, roomCode }) => {
    await new Promise((r) => setTimeout(r, 420));
    if (!bandSync.isConnected || bandSync.isLeader || isCalibrating) return;
    if (!leaderActionModalBackdrop?.hidden || !importModalBackdrop?.hidden) return;
    const sign = offsetMs > 0 ? '+' : '';
    const choice = await openLeaderActionModal({
      badge: t('band.restoreDelayBadge', { room: roomCode || bandSync.roomCode || '' }),
      title: t('band.restoreDelayTitle'),
      desc: t('band.restoreDelayDesc', {
        room: roomCode || bandSync.roomCode || '',
        name,
        sign,
        ms: offsetMs,
      }),
      primaryLabel: t('band.restoreDelayPrimary', { sign, ms: offsetMs }),
      secondaryLabel: t('band.restoreDelaySecondary'),
    });
    if (choice === 'primary' && bandSync.isConnected) {
      bandSync.setLatencyOffsetMs(offsetMs);
      bandSync.setTweetSyncStatus({
        status: 'synced',
        offsetMs,
        mode: mode || 'bt',
      });
      showToast(t('band.restoreDelayToast', { sign, ms: offsetMs }), 2600);
    }
  },
  onKicked: ({ byName } = {}) => {
    if (engine.isPlaying) {
      engine.stop();
      releaseWakeLock();
      renderPlayState();
    }
    leaderBtCalPendingTargetId = '';
    pendingLeaderBtTarget = null;
    leaderBtCalAssistRequest = null;
    isTweetHelpTempRoom = false;
    lastTweetHelpQrCode = '';
    syncedSongTitle = '';
    postTweetReminderState = null;
    setTempMuted(false);
    renderSongBar();
    renderSyncUI(bandSync.getSnapshot());
    showToast(t('toast.kickedFromRoom', { name: byName || 'Band Leader' }), 3600);
  },
});

function isFollowerLocked() {
  return bandSync.isConnected && !bandSync.isLeader;
}

function guardFollowerControl() {
  if (isFollowerLocked()) {
    showToast(t('toast.controlledByLeader'));
    return true;
  }
  return false;
}

function emitLeaderStateNow() {
  if (!bandSync.isLeader) return;
  const snap = getCurrentSyncStateSnapshot();
  if (engine.isPlaying) {
    const nextAnchor = engine.getNextBeatAnchor();
    const anchorMasterMs =
      nextAnchor.perfMs + engine.getAppliedHardwareLatencyMs() - bandSync.latencyOffsetMs;
    bandSync.broadcastReanchor(snap, anchorMasterMs, nextAnchor.absoluteBeat);
  } else {
    bandSync.broadcastState(snap);
  }
}

function broadcastStateIfLeader(immediate = false) {
  if (!bandSync.isLeader) return;
  if (immediate) {
    clearTimeout(syncStateThrottleId);
    syncStateThrottleId = null;
    emitLeaderStateNow();
    return;
  }
  if (syncStateThrottleId) return;
  syncStateThrottleId = setTimeout(() => {
    syncStateThrottleId = null;
    emitLeaderStateNow();
  }, 90);
}

// ============================================================================
// Engine Sync & Renderers
// ============================================================================
function getResolvedStageCueLang() {
  if (state.stageCueLang === 'zh-HK') return 'zh-HK';
  if (state.stageCueLang === 'en') return 'en';
  return getActiveLanguage() === 'zh-HK' ? 'zh-HK' : 'en';
}

function syncEngineWithState() {
  engine.setBpm(state.bpm);
  engine.setBeatsPerBar(state.beatsPerBar);
  engine.setAccents(state.accents);
  engine.setPattern(state.patternId);
  engine.setSound(state.sound);
  engine.setVolume(state.volume / 100);
  engine.setAccentPower(state.accentPower / 100);
  engine.setAutoHardwareLatency(state.autoHwLatency);
  engine.setLatencyOffsetMs(bandSync.latencyOffsetMs);
  engine.setVoiceCueMode(state.stageCueMode);
  engine.setVoiceCueGender(state.stageCueVoice);
  engine.setVoiceCueLang(getResolvedStageCueLang());
}

function renderCustomThemeControls() {
  const hex = normalizeHexColor(state.customAccent);
  if (customSwatchDot) {
    customSwatchDot.style.background = hex;
  }
  if (customAccentHex) {
    customAccentHex.textContent = hex.toUpperCase();
  }
  if (customThemeModeBtn) {
    customThemeModeBtn.textContent = t(
      state.customThemeMode === 'light' ? 'settings.light' : 'settings.dark'
    );
  }
  if (customSpectrumPanel) {
    customSpectrumPanel.hidden = state.theme !== 'custom';
  }
  if (spectrumPad && spectrumPadThumb) {
    spectrumPad.style.backgroundColor = `hsl(${Math.round(customHsv.h)}, 100%, 50%)`;
    spectrumPadThumb.style.left = `${customHsv.s}%`;
    spectrumPadThumb.style.top = `${100 - customHsv.v}%`;
    spectrumPadThumb.style.backgroundColor = hex;
  }
  if (spectrumHueThumb) {
    const huePct = (customHsv.h / 360) * 100;
    spectrumHueThumb.style.left = `clamp(11px, ${huePct}%, calc(100% - 11px))`;
    spectrumHueThumb.style.backgroundColor = `hsl(${Math.round(customHsv.h)}, 100%, 50%)`;
  }
}

function updateMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    const sl = getActiveSetlist();
    const songTitle =
      (activeSongIndex >= 0 ? sl?.songs?.[activeSongIndex]?.title : '') ||
      syncedSongTitle ||
      t('app.title');
    if (typeof MediaMetadata === 'function') {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: songTitle,
        artist: `${state.bpm} BPM · ${state.beatsPerBar}/4`,
        album: 'Synctronome',
        artwork: [
          { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    }
    navigator.mediaSession.playbackState = engine.isPlaying
      ? isTempMuted
        ? 'paused'
        : 'playing'
      : 'none';
  } catch {
    // ignore unsupported MediaSession operations
  }
}

function initMediaSessionHandlers() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler('play', () => {
      if (isFollowerLocked()) {
        if (isTempMuted) setTempMuted(false);
        return;
      }
      if (!engine.isPlaying) togglePlay();
      else if (isTempMuted) setTempMuted(false);
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (isFollowerLocked()) {
        if (!isTempMuted) setTempMuted(true);
        return;
      }
      if (engine.isPlaying) togglePlay();
    });
    navigator.mediaSession.setActionHandler('stop', () => {
      if (isFollowerLocked()) {
        if (!isTempMuted) setTempMuted(true);
        return;
      }
      if (engine.isPlaying) togglePlay();
    });
  } catch {
    // ignore unsupported action handlers
  }
}

function renderTempMute() {
  const label = isTempMuted ? t('mute.on') : t('mute.off');
  [
    [mainMuteBtn, mainMuteLabel],
    [stageMuteBtn, stageMuteLabel],
  ].forEach(([btn, lbl]) => {
    if (btn) {
      btn.classList.toggle('is-muted', isTempMuted);
      btn.setAttribute('aria-pressed', String(isTempMuted));
    }
    if (lbl) {
      lbl.textContent = label;
    }
  });
  updateMediaSession();
}

function setTempMuted(muted, { showFeedback = false } = {}) {
  const next = Boolean(muted);
  if (next === isTempMuted) return;
  isTempMuted = next;
  engine.setMuted(isTempMuted);
  renderTempMute();
  if (showFeedback) {
    showToast(t(isTempMuted ? 'mute.mutedToast' : 'mute.unmutedToast'), 1800);
  }
}

function ensureUnmutedForAudioAction() {
  if (!isTempMuted) return;
  setTempMuted(false);
  showToast(t('mute.autoUnmutedToast'), 1800);
}

function triggerHapticPattern(pattern) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // ignore unsupported vibration errors
    }
  }
}

function applyEasterEggCuePadVisuals(cueStyle = state.stageCueStyle) {
  const showEasterOnPads = easterEggEnabled && cueStyle !== 'nextbar';
  if (stageLiveCueButtons && stageLiveCueButtons.length > 0) {
    stageLiveCueButtons.forEach((btn) => {
      const key = btn.dataset.liveCue;
      const titleEl = btn.querySelector('.stage-cue-pad-title');
      btn.classList.toggle('is-easter-egg', showEasterOnPads);
      if (!key || !titleEl) return;
      titleEl.textContent = showEasterOnPads ? t(`easter.${key}`) : t(`cue.${key}`);
    });
  }
}

function applyEasterEggState(enabled) {
  easterEggEnabled = Boolean(enabled);
  engine.setEasterEggEnabled(easterEggEnabled);
  if (easterEggRow) {
    easterEggRow.hidden = !easterEggUnlocked;
  }
  if (easterEggToggle) {
    easterEggToggle.checked = easterEggEnabled;
  }
  applyEasterEggCuePadVisuals(state.stageCueStyle);
}

function applyLanguage(pref = state.language) {
  const clean = ['auto', 'en', 'zh-HK'].includes(pref) ? pref : 'auto';
  state.language = clean;
  setActiveLanguagePref(clean);
  engine.setVoiceCueLang(getResolvedStageCueLang());
  if (langButtons && langButtons.length > 0) {
    langButtons.forEach((btn) => {
      const active = btn.dataset.lang === clean;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  applyI18nToDom();
  if (launchSplashSub) launchSplashSub.textContent = t('splash.sub', { ver: APP_VERSION });
  buildSoundGrid();
  buildPatternGrid();
  renderVolumeAndPower();
  renderPattern();
  renderSound();
  renderFlashMode();
  renderPlayState();
  renderTempMute();
  renderCustomThemeControls();
  renderMoreThemesToggle();
  renderStageCueMode();
  applyEasterEggState(easterEggEnabled);
  renderStageRamp();
  renderSetlistUI();
  renderSongBar();
  renderStageModePages();
  renderSyncUI(bandSync.getSnapshot());
}

function renderMoreThemesToggle(expanded = null) {
  if (!moreThemesWrap || !moreThemesToggleBtn) return;
  if (typeof expanded === 'boolean') {
    moreThemesWrap.hidden = !expanded;
  }
  const isOpen = !moreThemesWrap.hidden;
  moreThemesToggleBtn.setAttribute('aria-expanded', String(isOpen));
  moreThemesToggleBtn.textContent = t(isOpen ? 'settings.lessThemes' : 'settings.moreThemes');
}

function applyTheme(themeId) {
  const isCustom = themeId === 'custom';
  const valid = isCustom ? 'custom' : THEME_META_COLORS[themeId] ? themeId : 'amber';
  state.theme = valid;
  document.documentElement.dataset.theme = valid;
  if (valid === 'custom' || valid.startsWith('catppuccin-')) {
    renderMoreThemesToggle(true);
  }

  let metaColor = THEME_META_COLORS[valid] || THEME_META_COLORS.amber;
  let flashRgb = THEME_FLASH_RGB[valid] || THEME_FLASH_RGB.amber;

  if (isCustom) {
    const auto = buildAutoThemeTokens(state.customAccent, state.customThemeMode);
    Object.entries(auto.vars).forEach(([k, v]) => {
      document.documentElement.style.setProperty(k, v);
    });
    metaColor = auto.metaColor;
    flashRgb = auto.flashRgb;
  } else {
    CUSTOM_THEME_VAR_KEYS.forEach((k) => {
      document.documentElement.style.removeProperty(k);
    });
  }

  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', metaColor);
  }
  if (flashOverlay) {
    flashOverlay.style.setProperty('--flash-rgb', flashRgb);
    flashOverlay.style.background = `radial-gradient(circle at 50% 42%, rgba(${flashRgb}, 0.22) 0%, rgba(${flashRgb}, 0.42) 100%)`;
    flashOverlay.style.boxShadow = `inset 0 0 0 7px rgba(${flashRgb}, 0.9)`;
  }
  themeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.theme === valid);
  });
  renderCustomThemeControls();
}

function renderBeatBars() {
  beatGrid.innerHTML = '';
  beatBarEls = [];

  for (let i = 0; i < state.beatsPerBar; i++) {
    const level = state.accents[i] ?? 1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'beat-bar';
    btn.dataset.index = String(i);
    btn.dataset.level = String(level);
    btn.setAttribute('aria-label', `Beat ${i + 1}, level ${level}`);

    const pill = document.createElement('span');
    pill.className = 'beat-pill';

    const num = document.createElement('span');
    num.className = 'beat-num';
    num.textContent = String(i + 1);

    btn.append(pill, num);
    btn.addEventListener('click', () => {
      if (guardFollowerControl()) return;
      // Cycle: 3 (Strong) -> 2 (Accent) -> 1 (Normal) -> 0 (Mute) -> 3
      const nextLevel = level === 3 ? 2 : level === 2 ? 1 : level === 1 ? 0 : 3;
      state.accents[i] = nextLevel;
      engine.setAccents(state.accents);
      renderBeatBars();
      renderSongBar();
      broadcastStateIfLeader(true);
    });

    beatGrid.appendChild(btn);
    beatBarEls.push(btn);
  }

  renderStepMeter();
  renderStageBeatBars();
}

function buildStepMeterInto(
  containerEl,
  subPerBeat,
  hitSubs,
  beatsPerBar = state.beatsPerBar,
  accents = state.accents
) {
  if (!containerEl) return [];
  containerEl.innerHTML = '';
  const cells = [];
  for (let b = 0; b < beatsPerBar; b++) {
    const group = document.createElement('div');
    group.className = 'step-beat-group';
    const isMutedBeat = (accents[b] ?? 1) === 0;

    for (let s = 0; s < subPerBeat; s++) {
      const cell = document.createElement('span');
      cell.className = 'step-cell';
      if (s === 0) cell.classList.add('is-beat-head');
      if (hitSubs.has(s) && !isMutedBeat) cell.classList.add('is-pattern-hit');
      if (isMutedBeat) cell.classList.add('is-muted-beat');
      group.appendChild(cell);
      cells.push(cell);
    }

    containerEl.appendChild(group);
  }
  return cells;
}

function renderStepMeter() {
  const subPerBeat = getPatternGridSubdivisions(state.patternId, state.beatsPerBar);
  const pat = RHYTHM_PATTERNS[state.patternId] || RHYTHM_PATTERNS.quarter;

  const hitSubs = new Set();
  pat.steps.forEach((step) => {
    if (step.kind === 'silentBeat') return;
    const idx = Math.round(step.offset * subPerBeat) % subPerBeat;
    hitSubs.add(idx);
  });

  stepCellEls = buildStepMeterInto(stepMeterEl, subPerBeat, hitSubs);
  stageStepCellEls = buildStepMeterInto(stageStepMeterEl, subPerBeat, hitSubs);
}

function renderStepMeterVisibility() {
  const visible = Boolean(state.showStepMeter);
  if (stepMeterWrap) stepMeterWrap.hidden = !visible;
  if (stageStepMeterWrap) stageStepMeterWrap.hidden = !visible;
  if (toggleStepMeterBtn) {
    toggleStepMeterBtn.classList.toggle('is-active', visible);
    toggleStepMeterBtn.setAttribute('aria-pressed', String(visible));
  }
  if (stageStepMeterBtn) {
    stageStepMeterBtn.classList.toggle('is-active', visible);
    stageStepMeterBtn.setAttribute('aria-pressed', String(visible));
  }
  if (!visible) {
    clearStepMeterCells({ includeCal: false });
  }
}

function setShowStepMeter(enabled) {
  state.showStepMeter = Boolean(enabled);
  renderStepMeterVisibility();
  savePreferences(state);
}

let rampDrumProgrammaticUntil = 0;
let rampDrumScrollTimer = null;

function formatRampCuePreview(bars) {
  const bpb = Math.max(2, Math.min(4, Number(state.beatsPerBar) || 4));
  const tail = Array.from({ length: bpb - 1 }, (_, i) => i + 2).join('-');
  const goSeg = `Go-${tail}`;
  if (bars <= 0) return t('stage.cuePreviewLabel', { seq: goSeg });
  const segs = [];
  for (let b = bars; b >= 1; b--) {
    if (bars > 4 && b === bars - 1) {
      segs.push('…');
      continue;
    }
    if (bars > 4 && b < bars - 1 && b > 2) continue;
    segs.push(`${b}-${tail}`);
  }
  segs.push(goSeg);
  return t('stage.cuePreviewLabel', { seq: segs.join(' · ') });
}

function centerRampDrumItem(btn, { smooth = true } = {}) {
  if (!rampPickerList || !btn || rampPickerModalBackdrop?.hidden) return;
  const targetTop =
    btn.offsetTop - (rampPickerList.clientHeight - btn.offsetHeight) / 2;
  const maxScroll = Math.max(0, rampPickerList.scrollHeight - rampPickerList.clientHeight);
  const clamped = Math.max(0, Math.min(maxScroll, targetTop));
  if (Math.abs(rampPickerList.scrollTop - clamped) <= 1) return;
  rampDrumProgrammaticUntil = performance.now() + 340;
  rampPickerList.scrollTo({
    top: clamped,
    behavior: smooth ? 'smooth' : 'auto',
  });
}

function renderRampPickerDrum({ smooth = true, skipScroll = false } = {}) {
  const bars = RAMP_BAR_OPTIONS.includes(Number(state.stageRampBars))
    ? Number(state.stageRampBars)
    : 0;
  let activeItem = null;
  if (rampPickerItems && rampPickerItems.length > 0) {
    rampPickerItems.forEach((item) => {
      const active = Number(item.dataset.rampBars) === bars;
      if (active) activeItem = item;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-selected', String(active));
    });
  }
  if (rampPickerCuePreview) {
    rampPickerCuePreview.textContent = formatRampCuePreview(bars);
  }
  if (activeItem && !skipScroll) {
    centerRampDrumItem(activeItem, { smooth });
  }
}

function renderStageRamp(opts = {}) {
  const bars = RAMP_BAR_OPTIONS.includes(Number(state.stageRampBars))
    ? Number(state.stageRampBars)
    : 0;
  if (stageRampValueText) {
    stageRampValueText.textContent = String(bars);
  }
  const optIdx = RAMP_BAR_OPTIONS.indexOf(bars);
  if (stageRampDecBtn) stageRampDecBtn.disabled = optIdx <= 0;
  if (stageRampIncBtn) stageRampIncBtn.disabled = optIdx >= RAMP_BAR_OPTIONS.length - 1;
  renderRampPickerDrum(opts);
}

function setStageRampBars(bars, opts = {}) {
  const clean = RAMP_BAR_OPTIONS.includes(Number(bars)) ? Number(bars) : 0;
  state.stageRampBars = clean;
  renderStageRamp(opts);
  savePreferences(state);
}

function openRampPickerModal() {
  if (!rampPickerModalBackdrop) return;
  openModalLayer(rampPickerModalBackdrop, 'rampPicker');
  requestAnimationFrame(() => renderRampPickerDrum({ smooth: false }));
}

function closeRampPickerModal(opts = {}) {
  if (!rampPickerModalBackdrop) return;
  closeModalLayer(rampPickerModalBackdrop, 'rampPicker', opts);
}

function setStageSettingsOpen(open) {
  stageSettingsOpen = Boolean(open);
  if (stageSettingsDrawer) {
    stageSettingsDrawer.hidden = !stageSettingsOpen;
  }
  if (stageToolsToggleBtn) {
    stageToolsToggleBtn.setAttribute('aria-expanded', String(stageSettingsOpen));
  }
  requestAnimationFrame(updateStageScrollIndicators);
}

function renderStageCueMode() {
  const mode = state.stageCueMode && state.stageCueMode !== 'off' ? 'on' : 'off';
  const voice = state.stageCueVoice === 'female' ? 'female' : 'male';
  const cueLang = ['auto', 'en', 'zh-HK'].includes(state.stageCueLang) ? state.stageCueLang : 'auto';
  const cueStyle = state.stageCueStyle === 'nextbar' ? 'nextbar' : 'now';
  if (cueModeButtons && cueModeButtons.length > 0) {
    cueModeButtons.forEach((btn) => {
      const active = btn.dataset.cueMode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  if (stageCueGroupButtons && stageCueGroupButtons.length > 0) {
    stageCueGroupButtons.forEach((btn) => {
      const active = btn.dataset.stageCueMode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  if (cueLangButtons && cueLangButtons.length > 0) {
    cueLangButtons.forEach((btn) => {
      const active = btn.dataset.cueLang === cueLang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  if (cueVoiceButtons && cueVoiceButtons.length > 0) {
    cueVoiceButtons.forEach((btn) => {
      const active = btn.dataset.cueVoice === voice;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  if (stageCueStyleButtons && stageCueStyleButtons.length > 0) {
    stageCueStyleButtons.forEach((btn) => {
      const active = btn.dataset.stageCueStyle === cueStyle;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  const deckOpen = mode !== 'off' && !state.stageCueDeckHidden;
  const edgeVisible = mode !== 'off' && Boolean(state.stageCueDeckHidden);
  if (stageLiveCues) {
    stageLiveCues.hidden = mode === 'off';
    stageLiveCues.classList.toggle('is-closed', !deckOpen);
    stageLiveCues.setAttribute('aria-hidden', String(!deckOpen));
    stageLiveCues.classList.toggle('is-counted-mode', cueStyle === 'nextbar');
  }
  if (stageCueEdgeTab) {
    stageCueEdgeTab.hidden = !edgeVisible;
  }
  if (stageCueDeckToggleBtn) {
    stageCueDeckToggleBtn.classList.toggle('is-active', deckOpen);
    stageCueDeckToggleBtn.setAttribute('aria-pressed', String(deckOpen));
  }
  if (stageCueCountBadges && stageCueCountBadges.length > 0) {
    const b = Math.max(1, Math.min(12, Math.round(Number(state.beatsPerBar) || 4)));
    const countText =
      b <= 1
        ? '1'
        : b <= 5
        ? Array.from({ length: b - 1 }, (_, i) => i + 2).join('-')
        : `2–${b}`;
    stageCueCountBadges.forEach((badge) => {
      badge.textContent = countText;
      badge.hidden = cueStyle !== 'nextbar';
    });
  }
  if (stageLiveCueButtons && stageLiveCueButtons.length > 0) {
    const locked = isFollowerLocked();
    stageLiveCueButtons.forEach((btn) => {
      btn.classList.toggle('is-counted', cueStyle === 'nextbar');
      btn.disabled = locked;
    });
  }
  applyEasterEggCuePadVisuals(cueStyle);
}

function setStageCueMode(mode) {
  const prev = state.stageCueMode;
  const clean = mode && mode !== 'off' ? 'on' : 'off';
  state.stageCueMode = clean;
  if (clean === 'on' && prev === 'off') {
    state.stageCueDeckHidden = false;
  }
  engine.setVoiceCueMode(clean);
  if (clean === 'off') {
    stopVerbalCues();
  } else {
    engine.preloadVoiceCues();
  }
  renderStageCueMode();
  savePreferences(state);
  requestAnimationFrame(updateStageScrollIndicators);
}

function toggleStageCueDeckVisibility() {
  const mode = state.stageCueMode && state.stageCueMode !== 'off' ? 'on' : 'off';
  if (mode === 'off') {
    state.stageCueMode = 'on';
    state.stageCueDeckHidden = false;
    engine.setVoiceCueMode('on');
    engine.preloadVoiceCues();
  } else {
    state.stageCueDeckHidden = !state.stageCueDeckHidden;
  }
  renderStageCueMode();
  savePreferences(state);
  requestAnimationFrame(updateStageScrollIndicators);
}

function setStageCueStyle(style) {
  const clean = style === 'nextbar' ? 'nextbar' : 'now';
  state.stageCueStyle = clean;
  renderStageCueMode();
  savePreferences(state);
}

function setStageCueVoice(voice) {
  const clean = voice === 'male' ? 'male' : 'female';
  state.stageCueVoice = clean;
  engine.setVoiceCueGender(clean);
  if (clean) {
    engine.preloadVoiceCues(clean, getResolvedStageCueLang());
  }
  renderStageCueMode();
  savePreferences(state);
  requestAnimationFrame(updateStageScrollIndicators);
}

function setStageCueLang(lang) {
  const clean = ['auto', 'en', 'zh-HK'].includes(lang) ? lang : 'auto';
  state.stageCueLang = clean;
  const resolved = getResolvedStageCueLang();
  engine.setVoiceCueLang(resolved);
  engine.preloadVoiceCues(state.stageCueVoice, resolved);
  renderStageCueMode();
  savePreferences(state);
}

function renderStageBeatBars() {
  if (!stageBeatGrid) return;
  stageBeatGrid.innerHTML = '';
  stageBeatBarEls = [];

  for (let i = 0; i < state.beatsPerBar; i++) {
    const level = state.accents[i] ?? 1;
    const bar = document.createElement('div');
    bar.className = 'stage-beat-bar';
    bar.dataset.level = String(level);

    const pill = document.createElement('span');
    pill.className = 'stage-beat-pill';

    bar.appendChild(pill);
    stageBeatGrid.appendChild(bar);
    stageBeatBarEls.push(bar);
  }
}

function renderBpm() {
  bpmValue.textContent = String(state.bpm);
  bpmSlider.value = String(state.bpm);
  const marking = getTempoMarking(state.bpm);
  tempoMarking.textContent = marking;
  updateSliderFill(bpmSlider);

  if (stageBpmValue) stageBpmValue.textContent = String(state.bpm);
  if (stageTempoMarking) stageTempoMarking.textContent = marking;
  updateMediaSession();
}

function renderBeatsCount() {
  beatsCountEl.textContent = String(state.beatsPerBar);
  if (stageTsValue) stageTsValue.textContent = `${state.beatsPerBar}/4`;
  renderBeatBars();
}

function renderPattern() {
  const patName = tPattern(state.patternId);
  currentPatternTag.textContent = patName;
  if (stageSubValue) {
    stageSubValue.textContent = patName;
  }

  quickRhythmButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.pattern === state.patternId);
  });
  openRhythmBtn.classList.toggle('is-active', !QUICK_PATTERNS.has(state.patternId));

  patternGrid.querySelectorAll('.pattern-card').forEach((card) => {
    card.classList.toggle('is-active', card.dataset.pattern === state.patternId);
  });
  renderStepMeter();
}

function renderSound() {
  currentSoundPill.textContent = tSound(state.sound);
  soundGrid.querySelectorAll('.sound-option').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.sound === state.sound);
  });
}

function renderVolumeAndPower() {
  volumeSlider.value = String(state.volume);
  const isBoost = state.volume > 100;
  volumeValue.textContent = isBoost
    ? `${state.volume}% (${t('settings.boostTag')})`
    : `${state.volume}%`;
  volumeValue.classList.toggle('is-boost', isBoost);
  if (volumeReset100Btn) {
    volumeReset100Btn.hidden = state.volume === 100;
  }
  updateSliderFill(volumeSlider);

  accentPowerSlider.value = String(state.accentPower);
  accentPowerValue.textContent = `${state.accentPower}%`;
  updateSliderFill(accentPowerSlider);
}

function renderFlashMode() {
  flashModeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.flash === state.flashMode);
  });
  if (stageFlashBtn && stageFlashLabel) {
    stageFlashBtn.classList.toggle('is-active', state.flashMode !== 'off');
    stageFlashLabel.textContent =
      state.flashMode === 'all'
        ? t('stage.flashAll')
        : state.flashMode === 'accent'
        ? t('stage.flashAccent')
        : t('stage.flashOff');
  }
}

function renderPlayState() {
  const playing = engine.isPlaying;
  const follower = isFollowerLocked();
  const audioBlocked = follower && !engine.isAudioRunning();

  playBtn.classList.toggle('is-playing', playing && !follower);
  playBtn.classList.toggle('is-follower', follower);
  playBtn.classList.toggle('is-synced-playing', follower && playing && !audioBlocked);
  playBtn.classList.toggle('is-audio-blocked', audioBlocked);
  playBtn.setAttribute('aria-pressed', String(playing));

  if (follower) {
    setElHidden(playIcon, true);
    setElHidden(stopIcon, true);
    if (playing && audioBlocked) {
      playBtnLabel.textContent = t('play.tapEnableSound');
    } else if (playing) {
      playBtnLabel.textContent = t('play.syncedPlaying');
    } else if (audioBlocked) {
      playBtnLabel.textContent = t('play.tapArmAudio');
    } else {
      playBtnLabel.textContent = t('play.armedWaiting');
    }
  } else {
    setElHidden(playIcon, playing);
    setElHidden(stopIcon, !playing);
    playBtnLabel.textContent = playing ? t('main.stop') : t('main.start');
  }

  brandDot.classList.toggle('is-playing', playing);
  if (stageBeatReadout) {
    stageBeatReadout.classList.toggle('is-playing', playing);
  }

  if (!playing) {
    pendingTransitionSongIdx = -1;
    if (stageTempoMarking) stageTempoMarking.classList.remove('is-ramping');
    brandDot.classList.remove('is-pulse');
    bpmValue.classList.remove('is-tick');
    flashOverlay.classList.remove('is-flash-strong', 'is-flash-beat');
    beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    clearStepMeterCells();
    stageBeatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    if (stageBeatReadout) stageBeatReadout.classList.remove('is-pulse');
    if (stageBeatNum) stageBeatNum.textContent = '—';
  }
  if (isStageMode) {
    const justStarted = !wasRenderPlaying && playing;
    updateStageActivePad({ scroll: justStarted });
  }
  wasRenderPlaying = playing;
  updateMediaSession();
}

function renderStageLock() {
  stageLockBtn.setAttribute('aria-pressed', String(isStageMode));
}

// ============================================================================
// Build Static Grids (8 Voices & 12 Rhythm Patterns)
// ============================================================================
function openModalLayer(backdropEl, layerName) {
  if (!backdropEl || !backdropEl.hidden) return;
  backdropEl.hidden = false;
  pushUiHistory(layerName);
}

function closeModalLayer(backdropEl, layerName, { fromHistory = false } = {}) {
  if (backdropEl) backdropEl.hidden = true;
  if (!fromHistory) {
    popUiHistoryTo(layerName);
  }
}

function openSoundModal() {
  openModalLayer(soundModalBackdrop, 'sound');
}

function closeSoundModal(opts) {
  closeModalLayer(soundModalBackdrop, 'sound', opts);
}

function extractRoomCodeFromQr(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const hashMatch = text.match(/#(?:room|help)=([A-Za-z0-9]{3,8})/i);
  if (hashMatch) return normalizeRoomCode(hashMatch[1]);
  const queryMatch = text.match(/[?&]room=([A-Za-z0-9]{3,8})/i);
  if (queryMatch) return normalizeRoomCode(queryMatch[1]);
  if (/^[A-Za-z0-9\s-]{3,12}$/.test(text)) {
    const clean = normalizeRoomCode(text);
    return clean.length >= 3 ? clean : null;
  }
  return null;
}

function loadJsQrFallback() {
  if (typeof window.jsQR === 'function') {
    return Promise.resolve(window.jsQR);
  }
  if (jsQrLoadPromise) return jsQrLoadPromise;
  jsQrLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = './js/jsqr.js';
    script.async = true;
    script.onload = () => {
      if (typeof window.jsQR === 'function') resolve(window.jsQR);
      else reject(new Error('QR decoder failed to initialize'));
    };
    script.onerror = () => reject(new Error('Could not load QR decoder'));
    document.head.appendChild(script);
  });
  return jsQrLoadPromise;
}

function closeQrScanner({ fromHistory = false } = {}) {
  qrScannerToken += 1;
  if (qrScannerRafId !== null) {
    cancelAnimationFrame(qrScannerRafId);
    qrScannerRafId = null;
  }
  if (qrScannerStream) {
    qrScannerStream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    qrScannerStream = null;
  }
  if (qrScannerVideo) {
    try {
      qrScannerVideo.pause();
      qrScannerVideo.srcObject = null;
    } catch {
      // ignore
    }
  }
  if (qrScannerBackdrop) qrScannerBackdrop.hidden = true;
  if (!fromHistory) {
    popUiHistoryTo('qrScanner');
  }
}

async function performJoinRoom(rawCode, mode = 'joined') {
  const code = normalizeRoomCode(rawCode);
  engine.unlockAudio();
  await engine.ensureRunning(220);
  if (engine.isPlaying) {
    engine.stop();
    releaseWakeLock();
    renderPlayState();
  }
  joinRoomInput.value = code;
  const ok = await bandSync.joinRoom(code);
  if (ok) {
    const key =
      mode === 'rejoined'
        ? 'toast.rejoinedRoom'
        : mode === 'scanned'
        ? 'toast.scannedJoinedRoom'
        : 'toast.joinedRoom';
    showToast(t(key, { code }));
  }
  return ok;
}

function stepActiveSong(delta, { allowRamp = false } = {}) {
  const sl = getActiveSetlist();
  if (!sl || sl.songs.length === 0) return;
  const baseIdx = activeSongIndex >= 0 ? activeSongIndex : 0;
  const targetIdx = (baseIdx + delta + sl.songs.length) % sl.songs.length;
  const runSwitch = async () => {
    if (allowRamp && engine.isPlaying && !isFollowerLocked()) {
      if (state.stageRampBars > 0) {
        transitionToSongInStage(targetIdx);
      } else {
        await switchStageSongZeroRamp(targetIdx);
      }
    } else {
      loadSongAtIndex(targetIdx, { restartIfPlaying: true });
    }
  };
  if (isStageMode) {
    runSwitch();
    return;
  }
  confirmUnsavedSongChanges(runSwitch);
}

async function openQrScanner() {
  if (!qrScannerBackdrop || !qrScannerVideo) return;
  engine.unlockAudio();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast(t('qr.cameraUnavailable'), 3200);
    return;
  }

  const myToken = ++qrScannerToken;
  const wasHidden = qrScannerBackdrop.hidden;
  qrScannerBackdrop.hidden = false;
  if (wasHidden) pushUiHistory('qrScanner');
  if (qrScannerStatus) {
    qrScannerStatus.textContent = t('qr.startingCamera');
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    if (myToken !== qrScannerToken || qrScannerBackdrop.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    qrScannerStream = stream;
    qrScannerVideo.srcObject = stream;
    await qrScannerVideo.play();

    let nativeDetector = null;
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const formats =
          typeof window.BarcodeDetector.getSupportedFormats === 'function'
            ? await window.BarcodeDetector.getSupportedFormats()
            : ['qr_code'];
        if (formats.includes('qr_code')) {
          nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
        }
      } catch {
        nativeDetector = null;
      }
    }

    let jsQrFn = null;
    let canvas = null;
    let ctx2d = null;
    if (!nativeDetector) {
      if (qrScannerStatus) qrScannerStatus.textContent = t('qr.loadingScanner');
      jsQrFn = await loadJsQrFallback();
      if (myToken !== qrScannerToken || qrScannerBackdrop.hidden) return;
      canvas = document.createElement('canvas');
      ctx2d = canvas.getContext('2d', { willReadFrequently: true });
    }

    if (qrScannerStatus) {
      qrScannerStatus.textContent = t('qr.pointAtLeader');
    }

    let lastScanAt = 0;
    const scanLoop = async (ts) => {
      if (myToken !== qrScannerToken || qrScannerBackdrop.hidden) return;
      if (ts - lastScanAt >= 110 && qrScannerVideo.readyState >= 2 && qrScannerVideo.videoWidth > 0) {
        lastScanAt = ts;
        let rawValue = null;
        try {
          if (nativeDetector) {
            const barcodes = await nativeDetector.detect(qrScannerVideo);
            if (barcodes && barcodes.length > 0) {
              rawValue = barcodes[0].rawValue || '';
            }
          } else if (jsQrFn && ctx2d) {
            const vw = qrScannerVideo.videoWidth;
            const vh = qrScannerVideo.videoHeight;
            const scale = Math.min(1, 480 / Math.max(vw, vh));
            const cw = Math.max(1, Math.round(vw * scale));
            const ch = Math.max(1, Math.round(vh * scale));
            if (canvas.width !== cw || canvas.height !== ch) {
              canvas.width = cw;
              canvas.height = ch;
            }
            ctx2d.drawImage(qrScannerVideo, 0, 0, cw, ch);
            const imgData = ctx2d.getImageData(0, 0, cw, ch);
            const decoded = jsQrFn(imgData.data, cw, ch, { inversionAttempts: 'dontInvert' });
            if (decoded && decoded.data) {
              rawValue = decoded.data;
            }
          }
        } catch {
          // ignore transient frame error
        }

        if (rawValue) {
          const code = extractRoomCodeFromQr(rawValue);
          if (code) {
            if (/#help=/i.test(rawValue)) {
              isTweetHelpHelperMode = true;
              pendingHelperRoomCode = code;
              helperDoneMessage = '';
            }
            closeQrScanner();
            await performJoinRoom(code, 'scanned');
            return;
          } else if (qrScannerStatus) {
            qrScannerStatus.textContent = t('qr.notRoomQr');
          }
        }
      }
      qrScannerRafId = requestAnimationFrame(scanLoop);
    };

    qrScannerRafId = requestAnimationFrame(scanLoop);
  } catch (err) {
    const msg =
      err?.name === 'NotAllowedError'
        ? t('qr.cameraDenied')
        : t('qr.cameraUnavailableHttps');
    if (qrScannerStatus) qrScannerStatus.textContent = msg;
    showToast(t('qr.cameraUnavailable'), 3200);
  }
}

function buildSoundGrid() {
  soundGrid.innerHTML = '';
  SOUND_VOICES.forEach((voice) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sound-option';
    btn.dataset.sound = voice.id;
    btn.innerHTML = `<span class="sound-name">${escapeHtml(tSound(voice.id))}</span><span class="sound-tag">${escapeHtml(tSoundTag(voice.id))}</span>`;
    btn.addEventListener('click', () => {
      state.sound = voice.id;
      engine.setSound(voice.id);
      engine.auditionVoice();
      renderSound();
      renderSongBar();
      savePreferences(state);
      closeSoundModal();
    });
    soundGrid.appendChild(btn);
  });
}

function buildPatternGrid() {
  patternGrid.innerHTML = '';
  Object.values(RHYTHM_PATTERNS).forEach((pat) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'pattern-card';
    card.dataset.pattern = pat.id;

    const dotsWrap = document.createElement('div');
    dotsWrap.className = 'pattern-dots';

    pat.steps.forEach((st) => {
      const dot = document.createElement('span');
      dot.className =
        st.kind === 'silentBeat'
          ? 'pattern-dot pattern-dot--rest'
          : st.kind === 'beat'
          ? 'pattern-dot pattern-dot--main'
          : 'pattern-dot';
      // Map offset 0..0.9 -> 10%..90% across visual timeline
      dot.style.left = `${12 + st.offset * 76}%`;
      dotsWrap.appendChild(dot);
    });

    const label = document.createElement('span');
    label.className = 'pattern-name';
    label.textContent = tPattern(pat.id);

    card.append(dotsWrap, label);
    card.addEventListener('click', () => {
      if (guardFollowerControl()) return;
      state.patternId = pat.id;
      engine.setPattern(pat.id);
      renderPattern();
      renderSongBar();
      broadcastStateIfLeader(true);
    });
    patternGrid.appendChild(card);
  });
}

// ============================================================================
// Tempo & Transport Actions
// ============================================================================
function setBpm(next, broadcast = true) {
  const clamped = Math.max(20, Math.min(300, Math.round(next)));
  if (clamped === state.bpm) return;
  state.bpm = clamped;
  engine.setBpm(clamped);
  renderBpm();
  renderSongBar();
  if (broadcast) broadcastStateIfLeader(false);
}

function setBeatsPerBar(next, customAccents = null) {
  const clamped = Math.max(1, Math.min(12, Math.round(next)));
  state.beatsPerBar = clamped;
  if (customAccents) {
    state.accents = customAccents.slice(0, clamped);
  } else {
    const updated = state.accents.slice(0, clamped);
    while (updated.length < clamped) {
      updated.push(updated.length === 0 ? 3 : 1);
    }
    state.accents = updated;
  }
  engine.setBeatsPerBar(clamped);
  engine.setAccents(state.accents);
  renderBeatsCount();
  renderSongBar();
  broadcastStateIfLeader(true);
}

async function confirmLeaderBtProfileBeforeStart() {
  if (!bandSync.isConnected || !bandSync.isLeader) return true;
  const snap = bandSync.getSnapshot();
  if (snap.activeOffsetProfile) return true;
  const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
  if (isSwitchBtReminderDismissed || !btDetected) return true;

  const matched = detectedOutputLabel
    ? bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId)
    : null;
  const btTarget =
    matched ||
    (snap.offsetProfiles || []).find((p) => p.calibrated && p.offsetMs !== 0) ||
    (snap.offsetProfiles || [])[0];
  if (!btTarget) return true;

  const sign = btTarget.offsetMs > 0 ? '+' : '';
  const choice = await openLeaderActionModal({
    badge: t('band.btPlayModalBadge'),
    title: t('band.btPlayModalTitle', { name: btTarget.name }),
    desc: t('band.btPlayModalDesc', {
      name: btTarget.name,
      sign,
      ms: btTarget.offsetMs,
    }),
    primaryLabel: t('band.btPlayModalPrimary', { name: btTarget.name }),
    secondaryLabel: t('band.btPlayModalSecondary'),
  });
  if (choice === 'cancel') return false;

  postTweetReminderState = null;
  if (choice === 'primary') {
    bandSync.setOffsetProfile(btTarget.id);
    applySinkForActiveProfile(bandSync.getSnapshot());
    showToast(
      t('band.switchedToProfileToast', {
        name: btTarget.name,
        sign,
        ms: btTarget.offsetMs,
      }),
      2400
    );
  } else if (btDetected) {
    isSwitchBtReminderDismissed = true;
  }
  renderSyncUI(bandSync.getSnapshot());
  return true;
}

async function startFromBeatOne({ countFirstBar = false, firstBarLeadWord = null } = {}) {
  stopSyncCheckSequence();
  engine.unlockAudio();
  const proceed = await confirmLeaderBtProfileBeforeStart();
  if (!proceed) return;
  syncEngineWithState();
  isStartingPlay = true;
  try {
    // Ensure AudioContext clock is actually running before computing synced start timestamp
    await engine.ensureRunning(260);
    if (countFirstBar && (state.stageCueMode !== 'off' || firstBarLeadWord)) {
      await engine.preloadVoiceCues();
      engine.armCountOverlay(state.beatsPerBar, { leadWord: firstBarLeadWord || null });
    }
    if (bandSync.isLeader) {
      const leadMs = bandSync.peers.size > 0 ? (bandSync.isP2pActive ? 280 : 600) : 45;
      const snap = getCurrentSyncStateSnapshot();
      if (countFirstBar) {
        snap.countFirstBar = true;
        if (firstBarLeadWord) snap.countFirstBarWord = firstBarLeadWord;
      }
      const localPerfStart = bandSync.broadcastStart(snap, leadMs);
      const targetAudioTime = acousticPerfToAudioTime(localPerfStart);
      engine.startAt(targetAudioTime, 0, 0);
    } else {
      engine.start();
    }
    requestWakeLock();
  } finally {
    isStartingPlay = false;
  }
  renderPlayState();
}

async function togglePlay() {
  if (isFollowerLocked()) {
    // Synchronously unlock Web Audio on iOS/Android inside the tap gesture
    engine.unlockAudio();
    await engine.ensureRunning(260);
    engine.preloadVoiceCues();
    if (bandSync.isLeaderPlaying && bandSync.activeTransport) {
      const anchor = bandSync.transportToLocalAnchor(bandSync.activeTransport);
      if (anchor) {
        const targetAudioTime = acousticPerfToAudioTime(anchor.localPerfMs);
        if (!engine.isPlaying) {
          engine.startAt(targetAudioTime, anchor.anchorBeat, anchor.anchorBeat);
          requestWakeLock();
        } else {
          engine.syncPhase(targetAudioTime, anchor.anchorBeat);
        }
      }
      showToast(t('toast.soundArmed'));
    } else {
      showToast(t('toast.audioArmedWait'));
    }
    renderPlayState();
    renderSyncUI(bandSync.getSnapshot());
    return;
  }

  if (isStartingPlay) return;

  if (engine.isPlaying) {
    engine.stop();
    stopVerbalCues();
    if (bandSync.isLeader) bandSync.broadcastStop();
    releaseWakeLock();
    renderPlayState();
    return;
  }

  await startFromBeatOne();
}

function transitionToSongInStage(songIdx) {
  if (guardFollowerControl() || isStartingPlay) return;
  const sl = getActiveSetlist();
  if (!sl || songIdx < 0 || songIdx >= sl.songs.length) return;
  if (!engine.isPlaying) {
    loadSongAtIndex(songIdx, { restartIfPlaying: false, broadcast: true });
    return;
  }
  const song = sl.songs[songIdx];
  const rampBars =
    RAMP_BAR_OPTIONS.includes(Number(state.stageRampBars)) && state.stageRampBars > 0
      ? Number(state.stageRampBars)
      : 1;
  pendingTransitionSongIdx = songIdx;
  updateStageActivePad({ scroll: true });
  if (state.stageCueMode !== 'off') {
    engine.preloadVoiceCues();
  }

  const minLeadSec =
    bandSync.isLeader && bandSync.peers.size > 0 ? (bandSync.isP2pActive ? 0.16 : 0.34) : 0.04;
  const boundary = engine.queueBarTransition({
    bpm: song.bpm,
    beatsPerBar: song.beatsPerBar,
    rampBars,
    accents: song.accents.slice(),
    patternId: song.patternId,
    sound: song.sound,
    accentPower: song.accentPower / 100,
    minLeadSec,
    forceVoiceCues: state.stageCueMode !== 'off',
    meta: { songIdx, songTitle: song.title },
  });

  if (stageTempoMarking) {
    stageTempoMarking.textContent = t('stage.nextBarRamp', { bpm: song.bpm, bars: rampBars });
    stageTempoMarking.classList.add('is-ramping');
  }

  if (bandSync.isLeader && boundary) {
    const startMasterMs =
      boundary.perfMs + engine.getAppliedHardwareLatencyMs() - bandSync.latencyOffsetMs;
    bandSync.broadcastRamp(
      {
        bpm: song.bpm,
        beatsPerBar: song.beatsPerBar,
        accents: song.accents.slice(),
        patternId: song.patternId,
        sound: song.sound,
        songTitle: song.title,
        voiceCueMode: state.stageCueMode,
      },
      {
        startMasterMs,
        startAbsBeat: boundary.absoluteBeat,
        startBpm: state.bpm,
        targetBpm: song.bpm,
        totalBeats: song.beatsPerBar * rampBars,
      }
    );
  }
}

async function restartFromBeatOne(
  pulseEl = null,
  { countFirstBar = false, firstBarLeadWord = null } = {}
) {
  if (guardFollowerControl() || isStartingPlay) return;
  if (pulseEl) {
    pulseEl.classList.remove('is-reset-pulse');
    void pulseEl.offsetWidth;
    pulseEl.classList.add('is-reset-pulse');
    setTimeout(() => pulseEl.classList.remove('is-reset-pulse'), 180);
  }

  if (engine.isPlaying) {
    engine.stop();
  }

  await startFromBeatOne({ countFirstBar, firstBarLeadWord });
}

async function switchStageSongZeroRamp(songIdx) {
  if (guardFollowerControl() || isStartingPlay) return;
  const wasPlaying = engine.isPlaying;
  loadSongAtIndex(songIdx, { restartIfPlaying: false, broadcast: !wasPlaying });
  if (!wasPlaying) return;
  await restartFromBeatOne(null, {
    countFirstBar: state.stageCueMode !== 'off',
    firstBarLeadWord: state.stageCueMode !== 'off' ? 'go' : null,
  });
}

function playStandaloneLiveCount(totalBeats, startAudioTime = null, leadWord = null) {
  const count = Math.max(1, Math.min(12, Math.round(Number(totalBeats) || state.beatsPerBar)));
  const beatSec = 60 / Math.max(20, Math.min(300, state.bpm));
  const baseAt = Number.isFinite(startAudioTime)
    ? Math.max((engine.audioCtx?.currentTime || 0) + 0.01, startAudioTime)
    : (engine.audioCtx?.currentTime || 0) + 0.02;
  for (let i = 0; i < count; i++) {
    if (i === 0 && leadWord) {
      engine.scheduleVoiceCueClip(leadWord, baseAt, beatSec * 0.96);
    } else {
      engine.scheduleVoiceCueNumber(i + 1, baseAt + i * beatSec, beatSec);
    }
  }
}

async function triggerLiveStageCue(cueKey, style = 'now', btnEl = null) {
  if (guardFollowerControl()) return;
  const isInstantEasterEgg = style !== 'nextbar' && easterEggEnabled;
  engine.unlockAudio();
  await engine.ensureRunning(260);
  if (!isInstantEasterEgg) {
    await engine.preloadVoiceCues();
  }

  clearLiveCueQueueVisuals();

  if (style === 'nextbar') {
    const leadWord = cueKey === 'count' ? null : cueKey;
    if (engine.isPlaying) {
      const minLeadSec =
        bandSync.isLeader && bandSync.peers.size > 0 ? (bandSync.isP2pActive ? 0.16 : 0.34) : 0.05;
      const nextBar = engine.getNextBarBoundary(minLeadSec);
      engine.armCountOverlay(state.beatsPerBar, {
        targetAbsBeat: nextBar.absoluteBeat,
        leadWord,
      });
      if (btnEl) {
        btnEl.classList.add('is-queued');
        const waitMs = Math.max(120, nextBar.perfMs - performance.now() + 60);
        liveCueQueueTimerId = setTimeout(() => {
          liveCueQueueTimerId = null;
          btnEl.classList.remove('is-queued');
          btnEl.classList.add('is-fired');
          setTimeout(() => btnEl.classList.remove('is-fired'), 320);
        }, waitMs);
      }
      if (bandSync.isLeader) {
        bandSync.broadcastLiveCue({
          kind: 'count',
          clipKey: leadWord || '',
          targetAbsBeat: nextBar.absoluteBeat,
          totalBeats: state.beatsPerBar,
        });
      }
      const cueI18nKey = cueKey ? `cue.${cueKey}` : 'cue.count';
      const translated = t(cueI18nKey);
      const label =
        translated && translated !== cueI18nKey
          ? translated
          : cueKey
          ? cueKey.charAt(0).toUpperCase() + cueKey.slice(1)
          : t('cue.count');
      showToast(
        t('toast.nextBarQueued', { label, seq: `2-${state.beatsPerBar}` }),
        1300
      );
      return;
    }

    if (btnEl) {
      btnEl.classList.add('is-fired');
      setTimeout(() => btnEl.classList.remove('is-fired'), 360);
    }
    const delaySec =
      bandSync.isLeader && bandSync.peers.size > 0 ? (bandSync.isP2pActive ? 0.18 : 0.34) : 0.02;
    const playAt = (engine.audioCtx?.currentTime || 0) + delaySec;
    if (bandSync.isLeader) {
      const masterMs =
        performance.now() + delaySec * 1000 + engine.getAppliedHardwareLatencyMs() - bandSync.latencyOffsetMs;
      bandSync.broadcastLiveCue({
        kind: 'standalone-count',
        clipKey: leadWord || '',
        targetMasterMs: masterMs,
        totalBeats: state.beatsPerBar,
      });
    }
    playStandaloneLiveCount(state.beatsPerBar, playAt, leadWord);
    return;
  }

  if (btnEl) {
    btnEl.classList.remove('is-fired');
    void btnEl.offsetWidth;
    btnEl.classList.add('is-fired');
    setTimeout(() => btnEl.classList.remove('is-fired'), 320);
  }

  const delaySec =
    bandSync.isLeader && bandSync.peers.size > 0 ? (bandSync.isP2pActive ? 0.18 : 0.34) : 0.02;
  const playAt = (engine.audioCtx?.currentTime || 0) + delaySec;
  if (bandSync.isLeader) {
    const masterMs =
      performance.now() + delaySec * 1000 + engine.getAppliedHardwareLatencyMs() - bandSync.latencyOffsetMs;
    bandSync.broadcastLiveCue({
      kind: 'clip',
      clipKey: cueKey,
      targetMasterMs: masterMs,
      easterEgg: isInstantEasterEgg,
    });
  }
  await engine.playImmediateVoiceCue(cueKey, playAt, { easterEgg: isInstantEasterEgg });
}

// ============================================================================
// Setlist Management & Sharing
// ============================================================================
function getActiveSetlist() {
  return (
    setlistStore.setlists.find((s) => s.id === setlistStore.activeSetlistId) ||
    setlistStore.setlists[0]
  );
}

function loadSongAtIndex(index, { restartIfPlaying = false, broadcast = true } = {}) {
  if (guardFollowerControl()) return;
  const sl = getActiveSetlist();
  if (!sl || index < 0 || index >= sl.songs.length) return;

  activeSongIndex = index;
  syncedSongTitle = '';
  const song = sl.songs[index];

  state.bpm = song.bpm;
  state.beatsPerBar = song.beatsPerBar;
  state.accents = song.accents.slice();
  state.patternId = song.patternId;
  state.sound = song.sound;
  state.accentPower = song.accentPower;

  syncEngineWithState();
  renderBpm();
  renderBeatsCount();
  renderPattern();
  renderSound();
  renderVolumeAndPower();
  renderSongBar();
  renderSetlistUI();
  if (isStageMode) {
    updateStageActivePad({ scroll: true });
  }

  if (restartIfPlaying && engine.isPlaying) {
    restartFromBeatOne();
  } else if (broadcast) {
    broadcastStateIfLeader(true);
  }
}

function hasUnsavedSongChanges() {
  if (isFollowerLocked()) return false;
  const sl = getActiveSetlist();
  if (!sl || activeSongIndex < 0 || activeSongIndex >= sl.songs.length) return false;
  const song = sl.songs[activeSongIndex];
  if (
    song.bpm !== state.bpm ||
    song.beatsPerBar !== state.beatsPerBar ||
    song.patternId !== state.patternId ||
    song.sound !== state.sound ||
    song.accentPower !== state.accentPower
  ) {
    return true;
  }
  if (!Array.isArray(song.accents) || song.accents.length !== state.accents.length) {
    return true;
  }
  return song.accents.some((v, i) => v !== state.accents[i]);
}

function updateActiveSong() {
  const sl = getActiveSetlist();
  if (!sl || activeSongIndex < 0 || activeSongIndex >= sl.songs.length) return;
  const existing = sl.songs[activeSongIndex];
  sl.songs[activeSongIndex] = sanitizeSong({
    id: existing.id,
    title: existing.title,
    bpm: state.bpm,
    beatsPerBar: state.beatsPerBar,
    accents: state.accents.slice(),
    patternId: state.patternId,
    sound: state.sound,
    accentPower: state.accentPower,
  });
  saveSetlistStore(setlistStore);
  syncActiveSetlistIfLeader();
  renderSongBar();
  renderSetlistUI();
  showToast(t('toast.updatedSong', { title: existing.title }));
}

function syncActiveSetlistIfLeader() {
  if (!bandSync.isLeader || bandSync.peerCount === 0) return;
  const sl = getActiveSetlist();
  if (!sl || sl.songs.length === 0) return;
  clearTimeout(setlistSyncDebounceId);
  setlistSyncDebounceId = setTimeout(() => {
    setlistSyncDebounceId = null;
    if (!bandSync.isLeader || bandSync.peerCount === 0) return;
    const latest = getActiveSetlist();
    if (latest && latest.songs.length > 0) {
      bandSync.pushSetlistToRoom(latest);
    }
  }, 350);
}

function renameSong(idx) {
  const sl = getActiveSetlist();
  if (!sl || idx < 0 || idx >= sl.songs.length) return;
  const song = sl.songs[idx];
  const next = window.prompt(t('prompt.renameSong'), song.title);
  if (!next || !next.trim()) return;
  song.title = next.trim().slice(0, 60);
  saveSetlistStore(setlistStore);
  syncActiveSetlistIfLeader();
  renderSetlistUI();
  renderSongBar();
  if (idx === activeSongIndex) {
    broadcastStateIfLeader(true);
  }
  showToast(t('toast.renamedTo', { title: song.title }));
}

function renderSongBar() {
  const sl = getActiveSetlist();
  const follower = isFollowerLocked();

  if (follower && syncedSongTitle) {
    songBar.hidden = false;
    activeSongTitle.textContent = syncedSongTitle;
    activeSongPos.textContent = t('song.syncedSong');
    prevSongBtn.hidden = true;
    nextSongBtn.hidden = true;
    bpmHeroRow.classList.remove('has-song-nav');
    saveSongBtn.hidden = true;
    clearSongBtn.hidden = true;
    return;
  }

  if (sl && activeSongIndex >= 0 && activeSongIndex < sl.songs.length) {
    const showNav = sl.songs.length > 1;
    songBar.hidden = false;
    activeSongTitle.textContent = sl.songs[activeSongIndex].title;
    activeSongPos.textContent = `${activeSongIndex + 1} / ${sl.songs.length} · ${sl.name}`;
    prevSongBtn.hidden = !showNav;
    nextSongBtn.hidden = !showNav;
    bpmHeroRow.classList.toggle('has-song-nav', showNav);
    saveSongBtn.hidden = !hasUnsavedSongChanges();
    clearSongBtn.hidden = false;
  } else {
    songBar.hidden = true;
    prevSongBtn.hidden = true;
    nextSongBtn.hidden = true;
    bpmHeroRow.classList.remove('has-song-nav');
    saveSongBtn.hidden = true;
  }
}

function renderSetlistUI() {
  setlistSelect.innerHTML = '';
  setlistStore.setlists.forEach((sl) => {
    const opt = document.createElement('option');
    opt.value = sl.id;
    opt.textContent = `${sl.name} (${sl.songs.length})`;
    opt.selected = sl.id === setlistStore.activeSetlistId;
    setlistSelect.appendChild(opt);
  });

  deleteSetlistBtn.disabled = setlistStore.setlists.length <= 1;

  const sl = getActiveSetlist();
  if (sl && activeSongIndex >= 0 && activeSongIndex < sl.songs.length) {
    updateSongBanner.hidden = false;
    updateSongName.textContent = sl.songs[activeSongIndex].title;
    updateActiveSongBtn.textContent = hasUnsavedSongChanges()
      ? t('setlist.saveChanges')
      : t('setlist.update');
  } else {
    updateSongBanner.hidden = true;
  }

  songListEl.innerHTML = '';

  if (!sl || sl.songs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = t('setlist.empty');
    songListEl.appendChild(empty);
    return;
  }

  sl.songs.forEach((song, idx) => {
    const row = document.createElement('div');
    row.className = 'song-row';
    if (idx === activeSongIndex) row.classList.add('is-current');

    const dragHandle = document.createElement('button');
    dragHandle.type = 'button';
    dragHandle.className = 'drag-handle';
    dragHandle.title = t('song.dragReorder');
    dragHandle.setAttribute('aria-label', `${t('song.dragReorder')} ${song.title}`);
    dragHandle.innerHTML =
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="5" y1="7" x2="19" y2="7"></line><line x1="5" y1="12" x2="19" y2="12"></line><line x1="5" y1="17" x2="19" y2="17"></line></svg>';
    attachSongDrag(dragHandle, row, idx);

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'song-row-main';
    const patName = tPattern(song.patternId);
    mainBtn.innerHTML = `
      <span class="song-row-title">${idx + 1}. ${escapeHtml(song.title)}</span>
      <span class="song-row-meta">${escapeHtml(
        t('setlist.songMeta', {
          bpm: song.bpm,
          beats: song.beatsPerBar,
          pat: patName,
          sound: tSound(song.sound),
        })
      )}</span>
    `;
    mainBtn.addEventListener('click', () => {
      const proceed = () => {
        loadSongAtIndex(idx);
        closeAllSheets();
      };
      if (idx === activeSongIndex) {
        proceed();
        return;
      }
      confirmUnsavedSongChanges(proceed);
    });

    const actions = document.createElement('div');
    actions.className = 'song-row-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'tiny-icon-btn';
    editBtn.textContent = '✎';
    editBtn.title = 'Rename Song';
    editBtn.addEventListener('click', () => renameSong(idx));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'tiny-icon-btn tiny-icon-btn--danger';
    delBtn.textContent = '✕';
    delBtn.title = 'Delete Song';
    delBtn.addEventListener('click', () => {
      sl.songs.splice(idx, 1);
      if (activeSongIndex === idx) activeSongIndex = -1;
      else if (activeSongIndex > idx) activeSongIndex -= 1;
      saveSetlistStore(setlistStore);
      syncActiveSetlistIfLeader();
      renderSetlistUI();
      renderSongBar();
      if (isStageMode) renderStageModePages();
    });

    actions.append(editBtn, delBtn);
    row.append(dragHandle, mainBtn, actions);
    songListEl.appendChild(row);
  });

  if (isStageMode) {
    renderStageModePages();
  }
}

function refreshSetlistRowNumbers(sl) {
  if (!sl || !songListEl) return;
  const rows = songListEl.querySelectorAll('.song-row');
  rows.forEach((r, i) => {
    const titleEl = r.querySelector('.song-row-title');
    const song = sl.songs[i];
    if (titleEl && song) {
      titleEl.textContent = `${i + 1}. ${song.title}`;
    }
  });
}

function attachSongDrag(handle, row, initialIdx) {
  let dragging = false;
  let dragIdx = initialIdx;
  let pointerId = null;

  handle.addEventListener('pointerdown', (e) => {
    const sl = getActiveSetlist();
    if (!sl || sl.songs.length < 2) return;
    e.preventDefault();
    dragging = true;
    dragIdx = Array.from(songListEl.children).indexOf(row);
    pointerId = e.pointerId;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore if capture is unavailable
    }
    row.classList.add('is-dragging');
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const sl = getActiveSetlist();
    if (!sl) return;
    const rows = Array.from(songListEl.querySelectorAll('.song-row'));
    const prevRow = rows[dragIdx - 1];
    const nextRow = rows[dragIdx + 1];

    if (prevRow) {
      const rect = prevRow.getBoundingClientRect();
      if (e.clientY < rect.top + rect.height * 0.5) {
        const [item] = sl.songs.splice(dragIdx, 1);
        sl.songs.splice(dragIdx - 1, 0, item);
        if (activeSongIndex === dragIdx) activeSongIndex = dragIdx - 1;
        else if (activeSongIndex === dragIdx - 1) activeSongIndex = dragIdx;
        // Move prevRow below row so row stays mounted and retains pointer capture
        songListEl.insertBefore(prevRow, row.nextSibling);
        dragIdx -= 1;
        refreshSetlistRowNumbers(sl);
        return;
      }
    }

    if (nextRow) {
      const rect = nextRow.getBoundingClientRect();
      if (e.clientY > rect.top + rect.height * 0.5) {
        const [item] = sl.songs.splice(dragIdx, 1);
        sl.songs.splice(dragIdx + 1, 0, item);
        if (activeSongIndex === dragIdx) activeSongIndex = dragIdx + 1;
        else if (activeSongIndex === dragIdx + 1) activeSongIndex = dragIdx;
        songListEl.insertBefore(nextRow, row);
        dragIdx += 1;
        refreshSetlistRowNumbers(sl);
      }
    }
  });

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;
    row.classList.remove('is-dragging');
    if (pointerId !== null) {
      try {
        if (handle.hasPointerCapture?.(pointerId)) {
          handle.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      pointerId = null;
    }
    saveSetlistStore(setlistStore);
    syncActiveSetlistIfLeader();
    renderSetlistUI();
    renderSongBar();
  };

  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);
  handle.addEventListener('lostpointercapture', finishDrag);
}

// ============================================================================
// Fullscreen Stage Mode
// ============================================================================
function confirmUnsavedSongChanges(onProceed, { onCancel = null, desc = '' } = {}) {
  if (!hasUnsavedSongChanges()) {
    onProceed();
    return;
  }
  const sl = getActiveSetlist();
  const currentSong = activeSongIndex >= 0 ? sl?.songs?.[activeSongIndex] : null;
  pendingUnsavedProceed = onProceed;
  pendingUnsavedCancel = onCancel;
  if (unsavedModalDesc) {
    unsavedModalDesc.textContent =
      desc ||
      t('unsaved.descSwitch', { title: currentSong?.title || 'Song' });
  }
  openModalLayer(unsavedModalBackdrop, 'unsaved');
}

function closeUnsavedModal({ fromHistory = false, runCancel = false } = {}) {
  const cancelFn = runCancel ? pendingUnsavedCancel : null;
  pendingUnsavedProceed = null;
  pendingUnsavedCancel = null;
  closeModalLayer(unsavedModalBackdrop, 'unsaved', { fromHistory });
  if (typeof cancelFn === 'function') {
    cancelFn();
  }
}

function enterStageMode({ bypassUnsavedGuard = false } = {}) {
  if (!bypassUnsavedGuard && !isStageMode && hasUnsavedSongChanges()) {
    const sl = getActiveSetlist();
    const songTitle = (activeSongIndex >= 0 ? sl?.songs?.[activeSongIndex]?.title : '') || 'Song';
    confirmUnsavedSongChanges(
      ({ saved } = {}) => {
        if (!saved && activeSongIndex >= 0) {
          loadSongAtIndex(activeSongIndex, { restartIfPlaying: engine.isPlaying, broadcast: true });
        }
        enterStageMode({ bypassUnsavedGuard: true });
      },
      { desc: t('unsaved.descStage', { title: songTitle }) }
    );
    return;
  }
  closeAllSheets();
  const wasStageMode = isStageMode;
  isStageMode = true;
  stageModeEl.hidden = false;
  if (!wasStageMode) {
    lastStageCol = 1;
    setStageSettingsOpen(false);
  }
  if (state.stageCueMode !== 'off') {
    engine.preloadVoiceCues();
  }
  renderStageLock();
  renderStageModeMeta();
  renderStageModePages({ preserveScroll: false });
  renderStageRamp();
  scrollStageToActiveSong(false);
  requestAnimationFrame(() => {
    if (isStageMode) scrollStageToActiveSong(false);
  });
  if (!wasStageMode) {
    pushUiHistory('stage');
    broadcastStateIfLeader(true);
  }
}

function exitStageMode({ fromHistory = false } = {}) {
  cancelCountIn();
  isStageMode = false;
  stageModeEl.hidden = true;
  renderStageLock();
  if (!fromHistory) {
    popUiHistoryTo('stage');
  }
  broadcastStateIfLeader(true);
}

function cancelCountIn() {
  countInToken += 1;
  stopVerbalCues();
  if (countInTimerId !== null) {
    clearTimeout(countInTimerId);
    countInTimerId = null;
  }
  countInPadIdx = -1;
  if (stagePagesViewport) {
    stagePagesViewport.querySelectorAll('.stage-pad.is-countin').forEach((el) => {
      el.classList.remove('is-countin');
    });
  }
  if (!engine.isPlaying) {
    beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    clearStepMeterCells();
    stageBeatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    if (stageBeatReadout) stageBeatReadout.classList.remove('is-pulse', 'is-playing');
    if (stageBeatNum) stageBeatNum.textContent = '—';
  }
}

function triggerCountInFlash(strong) {
  flashOverlay.classList.remove('is-flash-strong', 'is-flash-beat');
  void flashOverlay.offsetWidth;
  flashOverlay.classList.add(strong ? 'is-flash-strong' : 'is-flash-beat');
  clearTimeout(flashTimerId);
  flashTimerId = setTimeout(() => {
    flashOverlay.classList.remove('is-flash-strong', 'is-flash-beat');
  }, 75);
}

async function startWithCountIn(songIdx) {
  if (guardFollowerControl() || isStartingPlay) return;
  cancelCountIn();

  if (engine.isPlaying) {
    engine.stop();
    stopVerbalCues();
    if (bandSync.isLeader) bandSync.broadcastStop();
    releaseWakeLock();
    renderPlayState();
  }

  engine.unlockAudio();
  const proceed = await confirmLeaderBtProfileBeforeStart();
  if (!proceed) return;
  if (state.stageCueMode !== 'off') {
    engine.preloadVoiceCues();
  }
  loadSongAtIndex(songIdx, { broadcast: true });
  countInPadIdx = songIdx;
  updateStageActivePad({ scroll: true });

  const myToken = countInToken;
  const totalBeats = state.beatsPerBar;
  const beatMs = 60000 / state.bpm;
  const startPerf = performance.now();

  const stepCountIn = (beatIdx) => {
    if (countInToken !== myToken || !isStageMode) return;

    if (beatIdx >= totalBeats) {
      cancelCountIn();
      startFromBeatOne();
      return;
    }

    beatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    clearStepMeterCells();
    stageBeatBarEls.forEach((el) => el.classList.remove('is-active', 'is-sub-active'));
    if (beatBarEls[beatIdx]) beatBarEls[beatIdx].classList.add('is-active');
    if (stageBeatBarEls[beatIdx]) stageBeatBarEls[beatIdx].classList.add('is-active');

    if (stageBeatNum) stageBeatNum.textContent = `-${totalBeats - beatIdx}`;
    if (stageBeatReadout) {
      stageBeatReadout.classList.add('is-playing', 'is-pulse');
      clearTimeout(pulseTimerId);
      pulseTimerId = setTimeout(() => {
        if (stageBeatReadout) stageBeatReadout.classList.remove('is-pulse');
      }, 90);
    }

    triggerCountInFlash(beatIdx === 0);
    if (state.stageCueMode !== 'off') {
      const cueAudioAt = (engine.audioCtx?.currentTime || 0) + 0.008;
      engine.scheduleVoiceCueNumber(beatIdx + 1, cueAudioAt, beatMs / 1000);
    }

    const nextAt = startPerf + (beatIdx + 1) * beatMs;
    countInTimerId = setTimeout(() => stepCountIn(beatIdx + 1), Math.max(10, nextAt - performance.now()));
  };

  stepCountIn(0);
}

function renderStageModeMeta() {
  const sl = getActiveSetlist();
  if (stageSetlistName) {
    stageSetlistName.textContent = sl ? sl.name : 'Setlist';
  }
  if (stageBpmValue) stageBpmValue.textContent = String(state.bpm);
  if (stageTempoMarking) stageTempoMarking.textContent = getTempoMarking(state.bpm);
  if (stageTsValue) stageTsValue.textContent = `${state.beatsPerBar}/4`;
  if (stageSubValue) {
    stageSubValue.textContent = tPattern(state.patternId);
  }
  renderStageCueMode();

  const stageHintEl = document.getElementById('stageHint');
  if (stageHintEl) {
    stageHintEl.textContent = !bandSync.isConnected
      ? t('stage.hintSolo')
      : bandSync.isLeader
      ? t('stage.hintLeader')
      : t('stage.hintFollower');
  }

  if (stageSyncPill) {
    if (bandSync.isConnected) {
      stageSyncPill.hidden = false;
      stageSyncPill.textContent = bandSync.isLeader
        ? `LEADER · ${bandSync.roomCode}`
        : `SYNC · ${bandSync.roomCode}`;
    } else {
      stageSyncPill.hidden = true;
    }
  }
}

function updateColScrollCue(wrapEl, colEl) {
  if (!wrapEl || !colEl) return;
  const canScrollUp = colEl.scrollTop > 4;
  const canScrollDown = colEl.scrollTop + colEl.clientHeight < colEl.scrollHeight - 4;
  wrapEl.classList.toggle('has-scroll-up', canScrollUp);
  wrapEl.classList.toggle('has-scroll-down', canScrollDown);
}

function updateStageScrollIndicators() {
  updateColScrollCue(stageSongColWrap1, stageSongsCol1);
  updateColScrollCue(stageSongColWrap2, stageSongsCol2);
}

function createStageSongPad(song, globalIdx, colNum = 1) {
  const pad = document.createElement('button');
  pad.type = 'button';
  pad.className = 'stage-pad';
  pad.dataset.index = String(globalIdx);
  if (globalIdx === activeSongIndex) pad.classList.add('is-current');

  pad.innerHTML = `
    <span class="stage-pad-num">${globalIdx + 1}</span>
    <div class="stage-pad-main">
      <span class="stage-pad-bpm">${song.bpm}</span>
      <span class="stage-pad-title">${escapeHtml(song.title)}</span>
    </div>
  `;

  let holdTimer = null;
  let startX = 0;
  let startY = 0;
  let moved = false;
  let longPressed = false;

  pad.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    startX = e.clientX;
    startY = e.clientY;
    moved = false;
    longPressed = false;
    engine.unlockAudio();

    if (!isFollowerLocked()) {
      holdTimer = setTimeout(() => {
        if (!moved) {
          longPressed = true;
          if (navigator.vibrate) navigator.vibrate(25);
          startWithCountIn(globalIdx);
        }
      }, 450);
    }
  });

  pad.addEventListener('pointermove', (e) => {
    if (moved) return;
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
      moved = true;
      clearTimeout(holdTimer);
    }
  });

  const clearHold = () => clearTimeout(holdTimer);
  pad.addEventListener('pointerup', clearHold);
  pad.addEventListener('pointercancel', clearHold);

  pad.addEventListener('click', async () => {
    if (longPressed) {
      longPressed = false;
      return;
    }
    lastStageCol = colNum === 2 ? 2 : 1;
    cancelCountIn();
    if (isFollowerLocked()) {
      await togglePlay();
      return;
    }
    if (globalIdx === activeSongIndex && engine.isPlaying) {
      engine.stop();
      stopVerbalCues();
      if (bandSync.isLeader) bandSync.broadcastStop();
      releaseWakeLock();
      renderPlayState();
      return;
    }
    if (engine.isPlaying) {
      if (state.stageRampBars > 0) {
        transitionToSongInStage(globalIdx);
      } else {
        await switchStageSongZeroRamp(globalIdx);
      }
      return;
    }
    loadSongAtIndex(globalIdx, { broadcast: false });
    await restartFromBeatOne();
  });

  return pad;
}

function renderStageModePages({ preserveScroll = true } = {}) {
  if (!stagePagesViewport || !stageSongsCol1 || !stageSongsCol2) return;
  const sl = getActiveSetlist();
  const songs = sl ? sl.songs : [];

  const prevScroll1 = preserveScroll ? stageSongsCol1.scrollTop : 0;
  const prevScroll2 = preserveScroll ? stageSongsCol2.scrollTop : 0;

  stageSongsCol1.innerHTML = '';
  stageSongsCol2.innerHTML = '';

  if (songs.length === 0) {
    if (stageSongsCols) stageSongsCols.hidden = true;
    if (stageEmptyState) stageEmptyState.hidden = false;
    stagePrevSongBtn.disabled = true;
    stageNextSongBtn.disabled = true;
    stageSongCounter.textContent = '0 / 0';
    return;
  }

  if (stageSongsCols) stageSongsCols.hidden = false;
  if (stageEmptyState) stageEmptyState.hidden = true;

  const singleCol = songs.length <= 1;
  if (stageSongsCols) stageSongsCols.classList.toggle('is-single-col', singleCol);
  if (stageSongColWrap2) stageSongColWrap2.hidden = singleCol;
  if (singleCol) lastStageCol = 1;

  const countAttr = songs.length <= 2 ? String(songs.length) : 'many';
  stageSongsCol1.dataset.count = countAttr;
  stageSongsCol2.dataset.count = countAttr;

  songs.forEach((song, idx) => {
    stageSongsCol1.appendChild(createStageSongPad(song, idx, 1));
    if (!singleCol) {
      stageSongsCol2.appendChild(createStageSongPad(song, idx, 2));
    }
  });

  if (preserveScroll) {
    stageSongsCol1.style.scrollBehavior = 'auto';
    stageSongsCol2.style.scrollBehavior = 'auto';
    stageSongsCol1.scrollTop = prevScroll1;
    stageSongsCol2.scrollTop = prevScroll2;
    stageSongsCol1.style.scrollBehavior = '';
    stageSongsCol2.style.scrollBehavior = '';
  }

  updateStageActivePad({ scroll: false });
  requestAnimationFrame(updateStageScrollIndicators);
}

function updateStageActivePad({ scroll = true } = {}) {
  if (!stagePagesViewport) return;
  const sl = getActiveSetlist();
  const total = sl ? sl.songs.length : 0;
  const playing = engine.isPlaying;

  stagePagesViewport.querySelectorAll('.stage-pad').forEach((pad) => {
    const idx = Number(pad.dataset.index);
    const isCurrent = idx === activeSongIndex;
    pad.classList.toggle('is-current', isCurrent);
    pad.classList.toggle('is-playing', isCurrent && playing);
    pad.classList.toggle('is-countin', idx === countInPadIdx);
    pad.classList.toggle('is-transition-target', idx === pendingTransitionSongIdx);
  });

  const activeCol = total > 1 && lastStageCol === 2 ? 2 : 1;
  if (stageSongColWrap1) stageSongColWrap1.classList.toggle('is-active-col', activeCol === 1 && activeSongIndex >= 0);
  if (stageSongColWrap2) stageSongColWrap2.classList.toggle('is-active-col', activeCol === 2 && activeSongIndex >= 0);

  stagePrevSongBtn.disabled = total <= 1;
  stageNextSongBtn.disabled = total <= 1;
  stageSongCounter.textContent =
    total > 0 && activeSongIndex >= 0
      ? `${activeSongIndex + 1} / ${total}`
      : `— / ${total}`;

  renderStageModeMeta();
  if (scroll) {
    scrollStageToActiveSong(true);
  }
}

function scrollStageColToSecondSlot(colEl, targetIdx, smooth = true) {
  if (!colEl || targetIdx < 0) return;
  const slot1Idx = Math.max(0, targetIdx - 1);
  const slot1Pad = colEl.querySelector(`.stage-pad[data-index="${slot1Idx}"]`);
  const firstPad = colEl.querySelector('.stage-pad[data-index="0"]');
  if (!slot1Pad) return;
  const baseTop = firstPad ? firstPad.offsetTop : 0;
  const desiredTop = Math.max(0, slot1Pad.offsetTop - baseTop);
  const maxScroll = Math.max(0, colEl.scrollHeight - colEl.clientHeight);
  const finalTop = Math.min(maxScroll, desiredTop);
  if (!smooth) {
    colEl.style.scrollSnapType = 'none';
    colEl.style.scrollBehavior = 'auto';
    colEl.scrollTop = finalTop;
    void colEl.offsetHeight;
    colEl.style.scrollBehavior = '';
    colEl.style.scrollSnapType = '';
  } else if (typeof colEl.scrollTo === 'function') {
    colEl.scrollTo({
      top: finalTop,
      behavior: 'smooth',
    });
  } else {
    colEl.scrollTop = finalTop;
  }
}

function scrollStageToActiveSong(smooth = true) {
  if (!stagePagesViewport || activeSongIndex < 0) return;
  const col2Visible = Boolean(stageSongColWrap2 && !stageSongColWrap2.hidden);
  if (stageSongsCol1) {
    scrollStageColToSecondSlot(stageSongsCol1, activeSongIndex, smooth);
  }
  if (col2Visible && stageSongsCol2) {
    scrollStageColToSecondSlot(stageSongsCol2, activeSongIndex, smooth);
  }
  requestAnimationFrame(updateStageScrollIndicators);
  if (smooth) {
    setTimeout(updateStageScrollIndicators, 360);
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openImportModal(
  setlist,
  title,
  desc,
  { replaceId = '', sourceId = '', confirmLabel = 'Import & Open', cancelLabel = 'Cancel' } = {}
) {
  pendingImportSetlist = setlist;
  pendingImportReplaceId = replaceId;
  pendingImportSourceId = sourceId;
  importModalTitle.textContent = title;
  importModalDesc.textContent = desc;
  if (confirmImportBtn) confirmImportBtn.textContent = confirmLabel;
  if (cancelImportBtn) cancelImportBtn.textContent = cancelLabel;
  openModalLayer(importModalBackdrop, 'import');
}

function closeImportModal(opts) {
  pendingImportSetlist = null;
  pendingImportReplaceId = '';
  pendingImportSourceId = '';
  closeModalLayer(importModalBackdrop, 'import', opts);
}

function commitImportSetlist() {
  if (!pendingImportSetlist) return;
  const imported = pendingImportSetlist;
  const replaceIdx = pendingImportReplaceId
    ? setlistStore.setlists.findIndex((s) => s.id === pendingImportReplaceId)
    : -1;

  if (pendingImportSourceId) {
    imported.sourceId = pendingImportSourceId;
  }

  if (replaceIdx !== -1) {
    imported.id = setlistStore.setlists[replaceIdx].id;
    setlistStore.setlists[replaceIdx] = imported;
    setlistStore.activeSetlistId = imported.id;
    activeSongIndex =
      imported.songs.length === 0
        ? -1
        : activeSongIndex >= 0 && activeSongIndex < imported.songs.length
        ? activeSongIndex
        : 0;
  } else {
    setlistStore.setlists.push(imported);
    setlistStore.activeSetlistId = imported.id;
    activeSongIndex = imported.songs.length > 0 ? 0 : -1;
  }
  saveSetlistStore(setlistStore);

  closeImportModal();
  if (activeSongIndex >= 0 && !isFollowerLocked()) {
    loadSongAtIndex(activeSongIndex);
  }
  renderSetlistUI();
  renderSongBar();
  showToast(
    t(replaceIdx !== -1 ? 'toast.syncedSetlist' : 'toast.importedSetlist', {
      name: imported.name,
    })
  );
}

let pendingLeaderActionResolve = null;

function openLeaderActionModal({
  badge = 'BANDROOM',
  title = '',
  desc = '',
  primaryLabel = '',
  secondaryLabel = '',
} = {}) {
  if (!leaderActionModalBackdrop) {
    return Promise.resolve('cancel');
  }
  if (pendingLeaderActionResolve) {
    const prevResolve = pendingLeaderActionResolve;
    pendingLeaderActionResolve = null;
    prevResolve('cancel');
  }
  if (leaderActionBadge) leaderActionBadge.textContent = badge;
  if (leaderActionModalTitle) leaderActionModalTitle.textContent = title;
  if (leaderActionModalDesc) leaderActionModalDesc.textContent = desc;
  if (leaderActionPrimaryBtn) leaderActionPrimaryBtn.textContent = primaryLabel;
  if (leaderActionSecondaryBtn) {
    leaderActionSecondaryBtn.textContent = secondaryLabel;
    leaderActionSecondaryBtn.hidden = !secondaryLabel;
  }
  return new Promise((resolve) => {
    pendingLeaderActionResolve = resolve;
    openModalLayer(leaderActionModalBackdrop, 'leaderAction');
  });
}

function closeLeaderActionModal(result = 'cancel', opts = {}) {
  const resolve = pendingLeaderActionResolve;
  pendingLeaderActionResolve = null;
  if (leaderActionModalBackdrop) {
    closeModalLayer(leaderActionModalBackdrop, 'leaderAction', opts);
  }
  if (typeof resolve === 'function') {
    resolve(result);
  }
}

function openTweetTargetModal() {
  if (!tweetTargetModalBackdrop) return;
  renderTweetTargetPicker(bandSync.getSnapshot());
  openModalLayer(tweetTargetModalBackdrop, 'tweetTarget');
  if (selectedTweetTargetValue === '__new__') {
    requestAnimationFrame(() => tweetTargetCustomInput?.focus());
  }
}

function closeTweetTargetModal(opts) {
  if (tweetTargetModalBackdrop) {
    closeModalLayer(tweetTargetModalBackdrop, 'tweetTarget', opts);
  }
}

function openTweetSyncGuide() {
  if (!tweetSyncGuideBackdrop) return;
  openModalLayer(tweetSyncGuideBackdrop, 'tweetGuide');
}

function closeTweetSyncGuide(opts) {
  try {
    localStorage.setItem(TWEETSYNC_GUIDE_SEEN_KEY, '1');
  } catch {
    // ignore
  }
  if (tweetSyncGuideBackdrop) {
    closeModalLayer(tweetSyncGuideBackdrop, 'tweetGuide', opts);
  }
}

async function shareOrCopy(title, text, url) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch {
      // Fall through to clipboard if user cancels or share unavailable
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(t('toast.copiedLink'));
  } catch {
    window.prompt(t('prompt.copyLink'), url);
  }
}

// ============================================================================
// Band Sync UI Rendering
// ============================================================================
function getRoomInviteUrl(code) {
  return `${window.location.origin}${window.location.pathname}#room=${code}`;
}

function getTweetHelpInviteUrl(code) {
  return `${window.location.origin}${window.location.pathname}#help=${code}`;
}

function scrollSyncToSection(section = 'room') {
  if (!syncSheetBody) return;
  if (section === 'calibrate' && syncStepCalibrate) {
    requestAnimationFrame(() => {
      syncStepCalibrate.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  } else {
    syncSheetBody.scrollTop = 0;
  }
}

function renderRoomQr(code) {
  if (!roomQrSvg || !roomQrCard || !toggleQrBtn) return;
  if (!code || !isQrVisible) {
    roomQrCard.hidden = true;
    toggleQrBtn.setAttribute('aria-expanded', 'false');
    return;
  }
  if (lastQrRoomCode !== code || !roomQrSvg.innerHTML) {
    try {
      roomQrSvg.innerHTML = renderQrSvg(getRoomInviteUrl(code));
      lastQrRoomCode = code;
    } catch {
      roomQrSvg.innerHTML = '';
    }
  }
  if (roomQrCodeText) roomQrCodeText.textContent = code;
  roomQrCard.hidden = false;
  toggleQrBtn.setAttribute('aria-expanded', 'true');
}

function renderHwLatencyUI() {
  const rawHwMs = engine.getHardwareLatencyMs();
  const appliedMs = engine.getAppliedHardwareLatencyMs();
  if (autoHwLatencyToggle) {
    autoHwLatencyToggle.checked = Boolean(state.autoHwLatency);
  }
  if (hwLatencyDesc) {
    if (!engine.audioCtx) {
      hwLatencyDesc.textContent = state.autoHwLatency ? t('sync.hwActive') : t('sync.hwOffManual');
    } else if (rawHwMs > 0) {
      hwLatencyDesc.textContent = state.autoHwLatency
        ? t('sync.hwCompensating', { ms: appliedMs })
        : t('sync.hwOffReport', { ms: rawHwMs });
    } else {
      hwLatencyDesc.textContent = t('sync.hwZero');
    }
  }
  if (syncMetricHw) {
    syncMetricHw.textContent = state.autoHwLatency && appliedMs > 0 ? `-${appliedMs}ms` : '0ms';
  }
}

function renderSyncUI(snap) {
  const connected = snap.status === 'connected';
  const connecting = snap.status === 'connecting';
  const followerAudioBlocked = connected && !snap.isLeader && !engine.isAudioRunning();
  const isWarning = connected && ((!snap.hasActiveLeader && !snap.isSearchingRoom) || followerAudioBlocked);

  syncNavDot.classList.toggle('is-connected', connected);
  syncNavDot.classList.toggle('is-connecting', connecting);
  openSyncBtn.classList.toggle('is-sync-connected', connected && !isWarning);
  openSyncBtn.classList.toggle('is-sync-warning', isWarning);

  const isIdleTempRoom = Boolean(
    connected && snap.isLeader && isTweetHelpTempRoom && snap.peerCount === 0
  );
  const showBarConnected = connected && !isIdleTempRoom;

  // Primary Band Sync Quick Bar title + subtitle
  if (showBarConnected) {
    if (snap.isLeader) {
      syncNavLabel.textContent = t('sync.navLeader', { code: snap.roomCode });
      const modeTag = snap.peerCount > 0
        ? t(snap.transportMode === 'p2p' ? 'sync.modeP2pDirect' : 'sync.modeCloudRelay')
        : t('sync.leaderWaitingBand');
      if (syncBarSub) {
        syncBarSub.textContent = t('sync.leaderSub', {
          total: snap.peerCount + 1,
          mode: modeTag,
        });
      }
    } else if (snap.isSearchingRoom) {
      syncNavLabel.textContent = t('sync.navJoining', { code: snap.roomCode });
      if (syncBarSub) syncBarSub.textContent = t('sync.searchingLeader');
    } else if (!snap.hasActiveLeader) {
      syncNavLabel.textContent = t('sync.navRoom', { code: snap.roomCode });
      if (syncBarSub) syncBarSub.textContent = t('sync.noLeaderTap');
    } else if (followerAudioBlocked) {
      syncNavLabel.textContent = t('sync.navSync', { code: snap.roomCode });
      if (syncBarSub) syncBarSub.textContent = t('sync.tapBottomArm');
    } else {
      syncNavLabel.textContent = t('sync.navSynced', { code: snap.roomCode });
      const modeTag = t(snap.transportMode === 'p2p' ? 'sync.modeP2pShort' : 'sync.modeRelayShort');
      const rttTag = snap.hasClockSync && snap.rttMs !== null
        ? ` · ${snap.rttMs}ms`
        : t('sync.calibratingShort');
      if (syncBarSub) {
        syncBarSub.textContent = t('sync.followingLeader', {
          mode: modeTag,
          rtt: rttTag,
        });
      }
    }
  } else if (connecting) {
    syncNavLabel.textContent = t('sync.navConnecting', { code: snap.roomCode || '' }).trim();
    if (syncBarSub) syncBarSub.textContent = t('sync.joiningBandroom');
  } else {
    syncNavLabel.textContent = t('topbar.bandroom');
    const recentCode = loadRecentRoomCode();
    if (syncBarSub) {
      syncBarSub.textContent = recentCode
        ? t('sync.tapCreateOrRejoin', { code: recentCode })
        : t('topbar.bandroomSub');
    }
  }

  // Quick Calibrate / Profile pill on Sync Bar
  if (syncCalPillLabel && openSyncCalBtn) {
    const activeProf = snap.activeOffsetProfile;
    const sign = snap.latencyOffsetMs > 0 ? '+' : '';
    const shortName = activeProf ? `${activeProf.name.slice(0, 7)} ` : '';
    syncCalPillLabel.textContent = `${shortName}${sign}${snap.latencyOffsetMs}ms`;
    openSyncCalBtn.classList.toggle('has-offset', snap.latencyOffsetMs !== 0 || Boolean(activeProf));
  }

  const canQuickResync =
    connected &&
    !isTweetHelpHelperMode &&
    !snap.isLeader &&
    !snap.isSearchingRoom &&
    snap.hasActiveLeader;
  const isQuickResyncing = canQuickResync && !snap.hasClockSync;
  [mainResyncBtn, stageResyncBtn].forEach((btn) => {
    if (!btn) return;
    btn.hidden = !canQuickResync;
    btn.classList.toggle('is-resyncing', isQuickResyncing);
    const labelSpan = btn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = isQuickResyncing ? t('band.resyncingShort') : t('band.resync');
    }
  });

  if (showBarConnected) {
    syncStatusBadge.hidden = false;
    syncStatusBadge.classList.toggle('is-warning', isWarning);

    if (snap.isLeader) {
      const modeTag = snap.peerCount > 0 ? (snap.transportMode === 'p2p' ? ' · P2P' : ' · RELAY') : '';
      syncStatusBadge.textContent = t('sync.badgeLeader', {
        code: snap.roomCode,
        total: snap.peerCount + 1,
        mode: modeTag,
      });
    } else if (snap.isSearchingRoom) {
      syncStatusBadge.textContent = t('sync.badgeJoining', { code: snap.roomCode });
    } else if (!snap.hasActiveLeader) {
      syncStatusBadge.textContent = t('sync.badgeNoLeader', { code: snap.roomCode });
    } else if (followerAudioBlocked) {
      syncStatusBadge.textContent = snap.isLeaderPlaying
        ? t('sync.badgeTapUnmute')
        : t('sync.badgeTapArm');
    } else if (!snap.hasClockSync) {
      syncStatusBadge.textContent = t('sync.badgeCalibrating');
    } else {
      const modeLabel = snap.transportMode === 'p2p' ? 'P2P' : 'RELAY';
      const jitterText =
        snap.jitterMs !== null ? ` ±${Math.max(1, snap.jitterMs)}ms` : '';
      syncStatusBadge.textContent = `${modeLabel}${jitterText}`;
    }
  } else {
    syncStatusBadge.hidden = true;
    syncStatusBadge.classList.remove('is-warning');
  }

  const showConnectedInStep1 = connected && !isIdleTempRoom;

  syncDisconnectedPanel.hidden = showConnectedInStep1;
  syncConnectedPanel.hidden = !showConnectedInStep1;

  // One-Tap Rejoin Recent Room banner when disconnected or only idling in background temp QR
  if (!showConnectedInStep1 && rejoinRoomBanner && rejoinRoomCode) {
    const recentCode = loadRecentRoomCode();
    rejoinRoomBanner.hidden = !recentCode;
    if (recentCode) rejoinRoomCode.textContent = recentCode;
  }

  if (!showConnectedInStep1) {
    isQrVisible = false;
    renderRoomQr(null);
  }

  if (snap.status === 'error' && snap.errorMessage) {
    syncAlert.textContent = snap.errorMessage;
    syncAlert.hidden = false;
  } else if (connecting) {
    syncAlert.textContent = snap.errorMessage || t('sync.connectingRoom', { code: snap.roomCode });
    syncAlert.hidden = false;
  } else {
    syncAlert.hidden = true;
  }

  if (syncQualityCard) syncQualityCard.hidden = !connected || isIdleTempRoom || isTweetHelpHelperMode;
  if (syncStepSetlist) syncStepSetlist.hidden = !(connected && snap.isLeader && !isIdleTempRoom) || isTweetHelpHelperMode;
  if (syncStepRoom) syncStepRoom.hidden = isTweetHelpHelperMode;
  if (syncStepCalibrate) syncStepCalibrate.hidden = isTweetHelpHelperMode;
  if (secondaryCalDetails) secondaryCalDetails.hidden = isTweetHelpHelperMode;
  if (syncTitle) {
    syncTitle.textContent = isTweetHelpHelperMode ? t('helper.sheetTitle') : t('band.title');
  }
  renderHelperModeUI(snap);

  if (connected) {
    roomCodeDisplay.textContent = snap.roomCode;
    renderRoomQr(snap.roomCode);

    if (snap.isLeader) {
      roleBannerText.textContent = t('sync.roleLeader');
      resyncNowBtn.hidden = true;
      claimLeaderBtn.hidden = true;
    } else if (snap.isSearchingRoom) {
      roleBannerText.textContent = t('sync.roleSearching', { code: snap.roomCode });
      resyncNowBtn.hidden = true;
      claimLeaderBtn.hidden = true;
    } else if (!snap.hasActiveLeader) {
      roleBannerText.textContent = t('sync.roleNoLeader');
      resyncNowBtn.hidden = true;
      claimLeaderBtn.hidden = false;
      claimLeaderBtn.textContent = t('band.claimLeader');
    } else {
      roleBannerText.textContent = t('sync.roleFollowing');
      resyncNowBtn.hidden = false;
      claimLeaderBtn.hidden = false;
      claimLeaderBtn.textContent = t('band.takeLeader');
    }

    // Sync Health Diagnostics
    if (syncQualityBadge && syncMetricLink && syncMetricRtt && syncMetricJitter) {
      const linkText = snap.transportMode === 'p2p' ? 'P2P LAN' : (snap.brokerLabel || t('sync.modeCloud'));
      syncMetricLink.textContent = linkText;
      syncMetricRtt.textContent = snap.isLeader
        ? t('sync.metricLeader')
        : snap.rttMs !== null
        ? `${snap.rttMs}ms`
        : '—';
      syncMetricJitter.textContent = snap.isLeader
        ? t('sync.metricMaster')
        : snap.jitterMs !== null
        ? `±${Math.max(1, snap.jitterMs)}ms`
        : '—';

      let grade = t('sync.gradeReady');
      let gradeClass = '';
      if (snap.isLeader) {
        grade = snap.peerCount > 0
          ? t(snap.transportMode === 'p2p' ? 'sync.gradeLockedP2p' : 'sync.gradeOnline')
          : t('sync.gradeWaiting');
        gradeClass = snap.peerCount > 0 ? (snap.transportMode === 'p2p' ? 'is-locked' : 'is-good') : '';
      } else if (!snap.hasClockSync || snap.rttMs === null) {
        grade = t('sync.gradeCalibrating');
        gradeClass = 'is-good';
      } else if (snap.transportMode === 'p2p' || (snap.rttMs <= 25 && (snap.jitterMs ?? 99) <= 6)) {
        grade = t('sync.gradeLocked');
        gradeClass = 'is-locked';
      } else if (snap.rttMs <= 65 && (snap.jitterMs ?? 99) <= 18) {
        grade = t('sync.gradeGood');
        gradeClass = 'is-good';
      } else {
        grade = t('sync.gradeFair');
        gradeClass = 'is-fair';
      }
      syncQualityBadge.textContent = grade;
      syncQualityBadge.className = `sync-quality-badge${gradeClass ? ` ${gradeClass}` : ''}`;
    }

    syncRttLabel.textContent = snap.isLeader
      ? t('sync.leaderSub', {
          total: snap.peerCount + 1,
          mode:
            snap.transportMode === 'p2p'
              ? t('sync.modeP2pDirect')
              : snap.brokerLabel || t('sync.modeCloudRelay'),
        })
      : snap.isSearchingRoom
      ? t('sync.badgeFinding')
      : !engine.isAudioRunning()
      ? t('sync.tapBottomArm')
      : snap.hasClockSync && snap.rttMs !== null
      ? `${snap.transportMode === 'p2p' ? t('sync.modeP2pDirect') : t('sync.modeCloudRelay')} · ${snap.rttMs}ms${
          snap.jitterMs !== null ? ` (±${Math.max(1, snap.jitterMs)}ms)` : ''
        }`
      : t('sync.badgeCalibratingClock');

function createPeerTweetBadge(tweetSync) {
  const ts = tweetSync || { status: 'uncalibrated', offsetMs: 0, reason: '' };
  const span = document.createElement('span');
  if (ts.status === 'synced') {
    const ms = Math.round(Number(ts.offsetMs || 0));
    const sign = ms > 0 ? '+' : '';
    span.className = 'peer-sync-badge is-synced';
    span.innerHTML = `✓ <span class="peer-sync-word">${escapeHtml(t('band.tweetSyncedWord'))} </span>${sign}${ms}ms`;
  } else if (ts.status === 'failed') {
    span.className = 'peer-sync-badge is-failed';
    span.textContent = `✕ ${t('band.tweetStatusFailed')}`;
    if (ts.reason) span.title = ts.reason;
  } else {
    span.className = 'peer-sync-badge is-pending';
    span.textContent = t('band.tweetStatusPending');
  }
  return span;
}

    // Peer List (include self at top)
    peerListEl.innerHTML = '';

    const selfRow = document.createElement('div');
    selfRow.className = 'peer-row';
    const selfMain = document.createElement('div');
    selfMain.className = 'peer-main';
    selfMain.innerHTML = `<span class="peer-name-text">${escapeHtml(t('sync.youTag', { name: snap.displayName }))}</span>${
      snap.isLeader ? `<span class="peer-tag">${escapeHtml(t('band.leaderBadge'))}</span>` : ''
    }`;
    const selfRight = document.createElement('div');
    selfRight.className = 'peer-right';
    selfRight.appendChild(createPeerTweetBadge(snap.selfTweetSync));
    selfRow.appendChild(selfMain);
    selfRow.appendChild(selfRight);
    peerListEl.appendChild(selfRow);

    snap.peers.forEach((peer) => {
      const row = document.createElement('div');
      row.className = 'peer-row';

      const left = document.createElement('div');
      left.className = 'peer-main';
      left.innerHTML = `<span class="peer-name-text">${escapeHtml(peer.name)}</span>${
        peer.isLeader ? `<span class="peer-tag">${escapeHtml(t('band.leaderBadge'))}</span>` : ''
      }`;
      row.appendChild(left);

      const right = document.createElement('div');
      right.className = 'peer-right';
      right.appendChild(createPeerTweetBadge(peer.tweetSync));

      if (snap.isLeader) {
        if (peer.tweetSync?.status === 'failed') {
          const retestBtn = document.createElement('button');
          retestBtn.type = 'button';
          retestBtn.className = 'small-action-btn small-action-btn--warn';
          retestBtn.textContent = t('band.retestPeer');
          retestBtn.disabled = isCalibrating || tapCalState.active || engine.isPlaying;
          retestBtn.addEventListener('click', () => {
            if (btCalPeerSelect) btCalPeerSelect.value = peer.id;
            runLeaderBtCalibration(peer.id);
          });
          right.appendChild(retestBtn);
        }

        const transferBtn = document.createElement('button');
        transferBtn.type = 'button';
        transferBtn.className = 'small-action-btn';
        transferBtn.textContent = t('sync.makeLeader');
        transferBtn.addEventListener('click', () => {
          bandSync.transferLeadership(peer.id);
          showToast(t('toast.transferredLeader', { name: peer.name }));
        });
        right.appendChild(transferBtn);

        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'small-action-btn small-action-btn--danger';
        kickBtn.textContent = t('sync.kickPeer');
        kickBtn.addEventListener('click', async () => {
          const choice = await openLeaderActionModal({
            badge: 'BANDROOM',
            title: t('band.kickModalTitle', { name: peer.name }),
            desc: t('band.kickModalDesc', { name: peer.name }),
            primaryLabel: t('band.kickModalPrimary'),
            secondaryLabel: t('band.cancel'),
          });
          if (choice !== 'primary') return;
          if (bandSync.kickPeer(peer.id)) {
            showToast(t('toast.kickedPeer', { name: peer.name }));
          }
        });
        right.appendChild(kickBtn);
      }

      row.appendChild(right);
      peerListEl.appendChild(row);
    });
  }

  syncOffsetSlider.value = String(snap.latencyOffsetMs);
  syncOffsetValue.textContent = `${snap.latencyOffsetMs > 0 ? '+' : ''}${snap.latencyOffsetMs} ms`;
  if (offsetSummaryValue) {
    const activeProf = snap.activeOffsetProfile;
    const sign = snap.latencyOffsetMs > 0 ? '+' : '';
    const label = activeProf
      ? activeProf.name
      : snap.latencyOffsetMs !== 0
      ? t('band.customOffsetLabel')
      : t('band.directZeroLabel');
    offsetSummaryValue.textContent = `${label} · ${sign}${snap.latencyOffsetMs} ms`;
  }
  updateSliderFill(syncOffsetSlider);
  renderOffsetProfilesUI(snap);
  renderLeaderBtReminder(snap);
  renderPostTweetReminder(snap);
  renderHwLatencyUI();

  if (tapCalBtn) {
    tapCalBtn.disabled = isCalibrating || tapCalState.active;
  }
  if (tapCalTestBtn) {
    tapCalTestBtn.disabled = isCalibrating || tapCalState.active || engine.isPlaying;
  }

  const showBtAutoCal =
    !connected || snap.isLeader || snap.hasActiveLeader;
  if (syncStep2EmptyHint) {
    syncStep2EmptyHint.hidden = showBtAutoCal;
  }

  if (!connected && !isTweetHelpTempRoomConnecting) {
    isTweetHelpTempRoom = false;
    lastTweetHelpQrCode = '';
  }

  if (leaderBtCalPendingTargetId && (!connected || !snap.isLeader || !snap.peers.some((p) => p.id === leaderBtCalPendingTargetId))) {
    leaderBtCalPendingTargetId = '';
  }
  if (leaderBtCalAssistRequest && (!connected || snap.isLeader || !snap.hasActiveLeader)) {
    leaderBtCalAssistRequest = null;
  }

  // Once the host has confirmed a profile and opened the temp QR, auto-send the mic request as soon as a friend joins
  if (
    connected &&
    snap.isLeader &&
    isTweetHelpTempRoom &&
    snap.peerCount > 0 &&
    pendingLeaderBtTarget &&
    !leaderBtCalPendingTargetId
  ) {
    const firstPeer = snap.peers[0];
    leaderBtCalPendingTargetId = firstPeer.id;
    bandSync.sendLeaderBtCalReq(firstPeer.id, pendingLeaderBtTarget.name || '');
    showToast(t('band.leaderBtWaitingToast', { name: firstPeer.name }), 3200);
  }

  if (leaderBtCalAssistCard && leaderBtCalAssistText) {
    const showAssist = Boolean(connected && !snap.isLeader && snap.hasActiveLeader && leaderBtCalAssistRequest);
    leaderBtCalAssistCard.hidden = !showAssist;
    if (showAssist) {
      leaderBtCalAssistText.textContent = t('band.leaderBtAssistPrompt', {
        name: leaderBtCalAssistRequest.fromName || 'Band Leader',
      });
      if (leaderBtCalAssistStartBtn) {
        leaderBtCalAssistStartBtn.disabled = isCalibrating || tapCalState.active || engine.isPlaying || !snap.hasClockSync;
      }
      if (leaderBtCalAssistDeclineBtn) {
        leaderBtCalAssistDeclineBtn.disabled = isCalibrating;
      }
    }
  }

  if (btAutoCalCard && btAutoCalBtn) {
    btAutoCalCard.hidden = !showBtAutoCal;
    if (showBtAutoCal) {
      const renderMyBtSvg = (isMyBt) => {
        if (!btCalGuide) return;
        btCalGuide.hidden = false;
        if (btSvgPhoneTitle) {
          btSvgPhoneTitle.textContent = isMyBt ? t('band.svgFriend') : t('band.svgLeader');
        }
        if (btSvgPhoneSub) {
          btSvgPhoneSub.textContent = isMyBt ? t('band.svgSpkOnly') : t('band.svgBtOff');
        }
        if (btSvgEarTitle) {
          btSvgEarTitle.textContent = isMyBt ? t('band.svgMyEarphones') : t('band.svgEarphones');
        }
        if (btSvgStep1) {
          btSvgStep1.textContent = isMyBt ? t('band.step1MyBtPill') : t('band.step1Pill');
        }
        if (btSvgStep2) {
          btSvgStep2.textContent = isMyBt ? t('band.step2MyBtPill') : t('band.step2Pill');
        }
        if (btSvgStep3) {
          btSvgStep3.textContent = t('band.step3Pill');
        }
      };

      if (!connected) {
        if (btCalModeRow) btCalModeRow.hidden = true;
        if (tweetHelpQrBox) tweetHelpQrBox.hidden = true;
        if (btCalPeerRow) btCalPeerRow.hidden = true;
        if (btArmTestBtn) btArmTestBtn.hidden = true;
        renderMyBtSvg(true);
        btAutoCalBtn.hidden = false;
        btAutoCalBtn.disabled =
          isTweetHelpTempRoomConnecting || isCalibrating || tapCalState.active || engine.isPlaying;
        btAutoCalBtn.textContent = isTweetHelpTempRoomConnecting
          ? t('band.openingTempQrBtn')
          : t('band.startTweetHelpTempBtn');
        if (btAutoCalStatus && !isCalibrating && btAutoCalStatus.dataset.calibrated !== '1') {
          btAutoCalStatus.textContent = isTweetHelpTempRoomConnecting
            ? t('band.openingTempQrStatus')
            : t('band.tweetHelpDisconnectedHint');
        }
      } else if (snap.isLeader && snap.peerCount === 0) {
        if (btCalModeRow) btCalModeRow.hidden = true;
        if (btCalPeerRow) btCalPeerRow.hidden = true;
        if (btArmTestBtn) btArmTestBtn.hidden = true;
        renderMyBtSvg(true);
        const alreadyCalibratedInTemp = Boolean(
          postTweetReminderState?.mode === 'leader-bt' ||
            btAutoCalStatus?.dataset.calibrated === '1'
        );
        const showTempQr = Boolean(
          isTweetHelpTempRoom &&
            snap.roomCode &&
            !isTweetHelpHelperMode &&
            !alreadyCalibratedInTemp
        );
        if (tweetHelpQrBox) {
          tweetHelpQrBox.hidden = !showTempQr;
          if (showTempQr) {
            if (tweetHelpRoomCode) tweetHelpRoomCode.textContent = snap.roomCode;
            if (tweetHelpCloseRoomBtn) tweetHelpCloseRoomBtn.hidden = !isTweetHelpTempRoom;
            if (tweetHelpQrSvg && lastTweetHelpQrCode !== snap.roomCode) {
              try {
                tweetHelpQrSvg.innerHTML = renderQrSvg(getTweetHelpInviteUrl(snap.roomCode));
                lastTweetHelpQrCode = snap.roomCode;
              } catch {
                tweetHelpQrSvg.innerHTML = '';
              }
            }
            if (tweetHelpQrHint) {
              tweetHelpQrHint.textContent = t('band.tweetHelpQrWaitingHint', {
                code: snap.roomCode,
              });
            }
          }
        }
        btAutoCalBtn.hidden = showTempQr;
        if (!showTempQr) {
          btAutoCalBtn.disabled = isCalibrating || tapCalState.active || engine.isPlaying;
          btAutoCalBtn.textContent = t('band.startTweetHelpTempBtn');
        }
        if (btAutoCalStatus && !isCalibrating && btAutoCalStatus.dataset.calibrated !== '1') {
          btAutoCalStatus.textContent = showTempQr
            ? t('band.tweetHelpWaitFriendStatus')
            : t('band.tweetHelpNeedFriendStatus');
        }
      } else if (snap.isLeader) {
        if (tweetHelpQrBox) tweetHelpQrBox.hidden = true;
        if (isTweetHelpTempRoom) {
          leaderTweetMode = 'leader-bt';
        } else if (leaderTweetMode !== 'leader-bt' && leaderTweetMode !== 'bt') {
          leaderTweetMode = 'leader-bt';
        }
        const isLeaderBtMode = leaderTweetMode === 'leader-bt';
        if (btCalModeRow) btCalModeRow.hidden = isTweetHelpTempRoom;
        btCalModeButtons.forEach((btn) => {
          const active = btn.dataset.tweetMode === leaderTweetMode;
          btn.classList.toggle('is-active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
        renderMyBtSvg(isLeaderBtMode);
        btAutoCalBtn.hidden = false;
        btAutoCalBtn.disabled =
          !leaderBtCalPendingTargetId && (isCalibrating || tapCalState.active || engine.isPlaying);
        if (btArmTestBtn) btArmTestBtn.hidden = true;
        if (btCalPeerRow && btCalPeerSelect) {
          const prevVal = btCalPeerSelect.value;
          btCalPeerSelect.innerHTML = '';
          if (snap.peers.length > 1 && !isLeaderBtMode) {
            const allCount = Math.min(snap.peers.length, MAX_BT_BATCH_PEERS);
            const allOpt = document.createElement('option');
            allOpt.value = '__all__';
            allOpt.textContent = t('sync.allBandmates', { n: allCount });
            btCalPeerSelect.appendChild(allOpt);
          }
          snap.peers.forEach((p) => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.name;
            btCalPeerSelect.appendChild(opt);
          });
          if (
            prevVal &&
            ((prevVal === '__all__' && snap.peers.length > 1 && !isLeaderBtMode) ||
              snap.peers.some((p) => p.id === prevVal))
          ) {
            btCalPeerSelect.value = prevVal;
          } else if (snap.peers.length > 1 && !isLeaderBtMode) {
            btCalPeerSelect.value = '__all__';
          } else if (snap.peers[0]) {
            btCalPeerSelect.value = snap.peers[0].id;
          }
          btCalPeerRow.hidden = snap.peers.length <= 1;
        }
        const selectedVal = btCalPeerSelect?.value;
        const isBatchSelected = !isLeaderBtMode && snap.peers.length > 1 && selectedVal === '__all__';
        const singlePeer = snap.peers.find((p) => p.id === selectedVal) || snap.peers[0];
        if (isLeaderBtMode) {
          if (leaderBtCalPendingTargetId) {
            const pendingPeer =
              snap.peers.find((p) => p.id === leaderBtCalPendingTargetId) || singlePeer;
            btAutoCalBtn.textContent = t('band.cancelRequestBtn', {
              name: pendingPeer?.name || 'Bandmate',
            });
          } else {
            btAutoCalBtn.textContent = t('band.requestPeerMicBtn', {
              name: singlePeer?.name || 'Bandmate',
            });
          }
        } else if (isBatchSelected) {
          const batchCount = Math.min(snap.peers.length, MAX_BT_BATCH_PEERS);
          btAutoCalBtn.textContent = t('sync.tweetAllBt', { n: batchCount });
        } else {
          btAutoCalBtn.textContent = singlePeer
            ? t('sync.tweetOneBt', { name: singlePeer.name })
            : t('sync.tweetBtEar');
        }
        if (btAutoCalStatus && !isCalibrating && btAutoCalStatus.dataset.calibrated !== '1') {
          if (isLeaderBtMode) {
            if (leaderBtCalPendingTargetId) {
              const pendingPeer =
                snap.peers.find((p) => p.id === leaderBtCalPendingTargetId) || singlePeer;
              btAutoCalStatus.textContent = t('band.leaderBtWaitingDesc', {
                name: pendingPeer?.name || 'Bandmate',
              });
            } else {
              btAutoCalStatus.textContent = t('band.leaderBtModeHint', {
                name: singlePeer?.name || 'Bandmate',
              });
            }
          } else {
            const estSec = Math.round(((Math.min(snap.peers.length, MAX_BT_BATCH_PEERS) + 1) * 2.1) + 1.5);
            btAutoCalStatus.textContent = isBatchSelected
              ? t('band.leaderBatchBtHint', { max: MAX_BT_BATCH_PEERS, sec: estSec })
              : t('band.leaderOneBtHint');
          }
        }
      } else {
        if (tweetHelpQrBox) tweetHelpQrBox.hidden = true;
        if (btCalModeRow) btCalModeRow.hidden = true;
        renderMyBtSvg(false);
        btAutoCalBtn.hidden = true;
        if (btArmTestBtn) {
          btArmTestBtn.hidden = false;
          btArmTestBtn.disabled = isCalibrating || tapCalState.active || engine.isPlaying;
        }
        if (btCalPeerRow) btCalPeerRow.hidden = true;
        if (btAutoCalStatus && btAutoCalStatus.dataset.calibrated !== '1') {
          btAutoCalStatus.textContent = t('band.followerTestGuide');
        }
      }
    }
  }

  if (earMatchCard && earMatchBtn) {
    earMatchCard.hidden = !connected;
    if (connected) {
      earMatchBtn.hidden = !snap.isLeader;
      earMatchBtn.disabled = engine.isPlaying || tapCalState.active || isCalibrating;
      if (earMatchStatus) {
        earMatchStatus.textContent = snap.isLeader
          ? t('band.earMatchLeaderDesc')
          : t('band.earMatchFollowerDesc');
      }
    }
  }

  if (autoCalCard && autoCalibrateBtn) {
    const showFollowerSpk = connected && !snap.isLeader && snap.hasActiveLeader;
    autoCalCard.hidden = !showFollowerSpk;
    if (showFollowerSpk) {
      const canRunRoomMic =
        !isCalibrating && !tapCalState.active && snap.hasClockSync;
      autoCalibrateBtn.hidden = false;
      autoCalibrateBtn.disabled = !canRunRoomMic;
      if (autoCalibrateStatus) {
        const hasStatusMsg =
          isCalibrating || autoCalibrateStatus.dataset.calibrated === '1' || !snap.hasClockSync;
        autoCalibrateStatus.hidden = !hasStatusMsg;
        if (!isCalibrating && autoCalibrateStatus.dataset.calibrated !== '1') {
          autoCalibrateStatus.textContent = !snap.hasClockSync
            ? t('band.roomMicWaitHint')
            : '';
        }
      }
    }
  }

  renderPlayState();
  renderSongBar();
  if (isStageMode) {
    renderStageModeMeta();
    renderStageCueMode();
  }
}

// ============================================================================
// Event Listeners
// ============================================================================

// Stage Mode (triggered from the topbar STAGE button)
stageLockBtn.addEventListener('click', () => {
  if (isStageMode) exitStageMode();
  else enterStageMode();
});

stageExitBtn.addEventListener('click', () => exitStageMode());

stageFlashBtn.addEventListener('click', () => {
  const order = ['off', 'accent', 'all'];
  const idx = order.indexOf(state.flashMode);
  state.flashMode = order[(idx + 1) % order.length];
  renderFlashMode();
  savePreferences(state);
});

if (stageCueDeckToggleBtn) {
  stageCueDeckToggleBtn.addEventListener('click', toggleStageCueDeckVisibility);
}
if (stageCueEdgeTab) {
  stageCueEdgeTab.addEventListener('click', () => {
    if (state.stageCueDeckHidden || state.stageCueMode === 'off') {
      toggleStageCueDeckVisibility();
    }
  });
}
if (stageCueCloseArrowBtn) {
  stageCueCloseArrowBtn.addEventListener('click', () => {
    if (!state.stageCueDeckHidden) {
      toggleStageCueDeckVisibility();
    }
  });
}

if (stageToolsToggleBtn) {
  stageToolsToggleBtn.addEventListener('click', () => {
    setStageSettingsOpen(!stageSettingsOpen);
  });
}

if (stageCueGroupButtons && stageCueGroupButtons.length > 0) {
  stageCueGroupButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.stageCueMode;
      setStageCueMode(mode);
      showToast(mode === 'on' ? t('toast.cuesOn') : t('toast.cuesOff'), 1500);
    });
  });
}

if (stageCueStyleButtons && stageCueStyleButtons.length > 0) {
  stageCueStyleButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setStageCueStyle(btn.dataset.stageCueStyle);
    });
  });
}

if (stageSongsCol1) {
  stageSongsCol1.addEventListener(
    'scroll',
    () => updateColScrollCue(stageSongColWrap1, stageSongsCol1),
    { passive: true }
  );
}
if (stageSongsCol2) {
  stageSongsCol2.addEventListener(
    'scroll',
    () => updateColScrollCue(stageSongColWrap2, stageSongsCol2),
    { passive: true }
  );
}
if (stageEmptyAddBtn) {
  stageEmptyAddBtn.addEventListener('click', () => {
    exitStageMode();
    renderSetlistUI();
    openSheet(setlistBackdrop);
  });
}

if (stageLiveCueButtons && stageLiveCueButtons.length > 0) {
  stageLiveCueButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const cueKey = btn.dataset.liveCue;
      const cueStyle = state.stageCueStyle === 'nextbar' ? 'nextbar' : 'now';
      if (cueKey) triggerLiveStageCue(cueKey, cueStyle, btn);
    });
  });
}

if (toggleStepMeterBtn) {
  toggleStepMeterBtn.addEventListener('click', () => {
    setShowStepMeter(!state.showStepMeter);
  });
}

if (stageStepMeterBtn) {
  stageStepMeterBtn.addEventListener('click', () => {
    setShowStepMeter(!state.showStepMeter);
  });
}

function selectRampBarsWithToast(bars, opts = {}) {
  const prev = state.stageRampBars;
  setStageRampBars(bars, opts);
  const next = state.stageRampBars;
  if (opts.onlyIfChanged && next === prev) return;
  if (!opts.silent) {
    const msg =
      next === 0
        ? t('toast.rampZero')
        : t('toast.rampBars', { bars: next, plural: next > 1 ? 's' : '' });
    showToast(msg, 1800);
  }
}

if (stageRampOpenBtn) {
  stageRampOpenBtn.addEventListener('click', openRampPickerModal);
}

if (stageRampDecBtn) {
  stageRampDecBtn.addEventListener('click', () => {
    const idx = RAMP_BAR_OPTIONS.indexOf(Number(state.stageRampBars));
    const nextIdx = Math.max(0, (idx === -1 ? 0 : idx) - 1);
    selectRampBarsWithToast(RAMP_BAR_OPTIONS[nextIdx], { onlyIfChanged: true });
  });
}

if (stageRampIncBtn) {
  stageRampIncBtn.addEventListener('click', () => {
    const idx = RAMP_BAR_OPTIONS.indexOf(Number(state.stageRampBars));
    const nextIdx = Math.min(RAMP_BAR_OPTIONS.length - 1, (idx === -1 ? 0 : idx) + 1);
    selectRampBarsWithToast(RAMP_BAR_OPTIONS[nextIdx], { onlyIfChanged: true });
  });
}

if (rampPickerItems && rampPickerItems.length > 0) {
  rampPickerItems.forEach((item) => {
    item.addEventListener('click', () => {
      const val = Number(item.dataset.rampBars);
      if (val === Number(state.stageRampBars)) {
        closeRampPickerModal();
        return;
      }
      selectRampBarsWithToast(val, { smooth: true, silent: true });
    });
  });
}

if (rampPickerList) {
  rampPickerList.addEventListener(
    'scroll',
    () => {
      if (performance.now() < rampDrumProgrammaticUntil) return;
      clearTimeout(rampDrumScrollTimer);
      rampDrumScrollTimer = setTimeout(() => {
        if (!rampPickerList || rampPickerItems.length === 0) return;
        const centerY = rampPickerList.scrollTop + rampPickerList.clientHeight / 2;
        let closest = null;
        let minDist = Infinity;
        rampPickerItems.forEach((item) => {
          const itemCenter = item.offsetTop + item.offsetHeight / 2;
          const dist = Math.abs(itemCenter - centerY);
          if (dist < minDist) {
            minDist = dist;
            closest = item;
          }
        });
        if (closest) {
          selectRampBarsWithToast(Number(closest.dataset.rampBars), {
            skipScroll: true,
            onlyIfChanged: true,
            silent: true,
          });
        }
      }, 90);
    },
    { passive: true }
  );
}

if (rampPickerCloseBtn) {
  rampPickerCloseBtn.addEventListener('click', () => closeRampPickerModal());
}
if (rampPickerDoneBtn) {
  rampPickerDoneBtn.addEventListener('click', () => closeRampPickerModal());
}
if (rampPickerModalBackdrop) {
  rampPickerModalBackdrop.addEventListener('click', (e) => {
    if (e.target === rampPickerModalBackdrop) closeRampPickerModal();
  });
}

stageBpmTrigger.addEventListener('click', () => {
  restartFromBeatOne(stageBpmTrigger);
});

bpmDisplayWrap.addEventListener('click', () => {
  if (engine.isPlaying) {
    restartFromBeatOne(bpmDisplayWrap);
  }
});

stagePrevSongBtn.addEventListener('click', () => stepActiveSong(-1, { allowRamp: true }));
stageNextSongBtn.addEventListener('click', () => stepActiveSong(1, { allowRamp: true }));

async function ensureTweetHelpTempRoomOpen() {
  if (bandSync.isConnected || isTweetHelpHelperMode || isTweetHelpTempRoomConnecting) return;
  isTweetHelpTempRoomConnecting = true;
  isTweetHelpTempRoom = true;
  lastTweetHelpQrCode = '';
  try {
    await bandSync.createRoom({ saveRecent: false });
    if (!bandSync.isConnected) {
      isTweetHelpTempRoom = false;
    }
  } finally {
    isTweetHelpTempRoomConnecting = false;
    renderSyncUI(bandSync.getSnapshot());
  }
}

const openSyncSheet = (section = 'room') => {
  engine.unlockAudio();
  engine.ensureRunning(200);
  refreshAudioOutputDetection({ autoSwitch: true });
  renderSyncUI(bandSync.getSnapshot());
  openSheet(syncBackdrop);
  scrollSyncToSection(section);
};

// Sheet Open / Close
if (currentSoundPill) {
  currentSoundPill.addEventListener('click', () => openSoundModal());
}
if (closeSoundModalBtn) {
  closeSoundModalBtn.addEventListener('click', () => closeSoundModal());
}
if (soundModalBackdrop) {
  soundModalBackdrop.addEventListener('click', (e) => {
    if (e.target === soundModalBackdrop) closeSoundModal();
  });
}
openSettingsBtn.addEventListener('click', () => openSheet(settingsBackdrop));
openRhythmBtn.addEventListener('click', () => openSheet(rhythmBackdrop));
openSetlistBtn.addEventListener('click', () => {
  renderSetlistUI();
  openSheet(setlistBackdrop);
});
openSyncBtn.addEventListener('click', () => openSyncSheet('room'));
if (openSyncCalBtn) {
  openSyncCalBtn.addEventListener('click', () => {
    setSecondaryCalOpen(true, { scroll: false });
    openSyncSheet('calibrate');
    requestAnimationFrame(() => {
      syncOffsetGroup?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  });
}
if (openAdvancedOffsetBtn) {
  openAdvancedOffsetBtn.addEventListener('click', () => {
    setSecondaryCalOpen(true, { scroll: false });
    requestAnimationFrame(() => {
      syncOffsetGroup?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  });
}
syncStatusBadge.addEventListener('click', () => openSyncSheet('room'));
stageSyncPill.addEventListener('click', () => openSyncSheet('room'));

if (syncOpenSetlistBtn) {
  syncOpenSetlistBtn.addEventListener('click', () => {
    closeAllSheets();
    renderSetlistUI();
    openSheet(setlistBackdrop);
  });
}
if (syncGoStageBtn) {
  syncGoStageBtn.addEventListener('click', () => {
    closeAllSheets();
    enterStageMode();
  });
}

if (scanQrJoinBtn) {
  scanQrJoinBtn.addEventListener('click', () => openQrScanner());
}
if (closeQrScannerBtn) {
  closeQrScannerBtn.addEventListener('click', () => closeQrScanner());
}
if (cancelQrScannerBtn) {
  cancelQrScannerBtn.addEventListener('click', () => closeQrScanner());
}
if (qrScannerBackdrop) {
  qrScannerBackdrop.addEventListener('click', (e) => {
    if (e.target === qrScannerBackdrop) closeQrScanner();
  });
}

if (rejoinRoomBtn) {
  rejoinRoomBtn.addEventListener('click', async () => {
    const code = loadRecentRoomCode();
    if (!code) return;
    await performJoinRoom(code, 'rejoined');
  });
}

if (toggleQrBtn) {
  toggleQrBtn.addEventListener('click', () => {
    if (!bandSync.roomCode) return;
    isQrVisible = !isQrVisible;
    renderRoomQr(bandSync.roomCode);
    if (isQrVisible && roomQrCard) {
      requestAnimationFrame(() => {
        roomQrCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  });
}

if (earMatchBtn) {
  earMatchBtn.addEventListener('click', () => {
    if (!bandSync.isLeader) return;
    if (isEarMatchActive) {
      stopSyncCheckSequence();
      bandSync.broadcastSyncCheckStop();
      showToast(t('band.earMatchStoppedToast'));
      return;
    }
    if (engine.isPlaying || tapCalState.active || isCalibrating) {
      showToast(t('band.stopEarMatchToast'));
      return;
    }
    const localTimes = bandSync.broadcastSyncCheck(16, 750, bandSync.isP2pActive ? 380 : 720, true);
    if (localTimes) {
      playSyncCheckSequence(localTimes, t('band.earMatchRunningToast'), { isLoop: true });
    }
  });
}

if (autoHwLatencyToggle) {
  autoHwLatencyToggle.addEventListener('change', (e) => {
    state.autoHwLatency = Boolean(e.target.checked);
    engine.setAutoHardwareLatency(state.autoHwLatency);
    savePreferences(state);
    renderHwLatencyUI();
    if (bandSync.isConnected && engine.isPlaying && bandSync.activeTransport?.isPlaying) {
      if (bandSync.isLeader) {
        const targetAudioTime = acousticPerfToAudioTime(
          bandSync.activeTransport.anchorMasterMs + bandSync.latencyOffsetMs
        );
        engine.syncPhase(targetAudioTime, bandSync.activeTransport.anchorBeat || 0);
      } else {
        const anchor = bandSync.transportToLocalAnchor(bandSync.activeTransport);
        if (anchor) {
          engine.syncPhase(acousticPerfToAudioTime(anchor.localPerfMs), anchor.anchorBeat);
        }
      }
    }
  });
}

document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
  btn.addEventListener('click', () => closeAllSheets());
});

[settingsBackdrop, rhythmBackdrop, setlistBackdrop, syncBackdrop].forEach((backdrop) => {
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeAllSheets();
  });
});

// BPM Slider
bpmSlider.addEventListener('input', (e) => {
  if (guardFollowerControl()) {
    bpmSlider.value = String(state.bpm);
    updateSliderFill(bpmSlider);
    return;
  }
  setBpm(Number(e.target.value));
});

// BPM Steppers (with hold-to-repeat)
stepButtons.forEach((btn) => {
  const delta = Number(btn.dataset.delta);
  let holdTimer = null;
  let repeatTimer = null;
  let handledByPointer = false;

  const stopHold = () => {
    clearTimeout(holdTimer);
    clearInterval(repeatTimer);
    holdTimer = null;
    repeatTimer = null;
  };

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (guardFollowerControl()) return;
    handledByPointer = true;
    setBpm(state.bpm + delta);
    holdTimer = setTimeout(() => {
      repeatTimer = setInterval(() => setBpm(state.bpm + delta), 75);
    }, 350);
  });

  btn.addEventListener('pointerup', stopHold);
  btn.addEventListener('pointercancel', stopHold);
  btn.addEventListener('pointerleave', stopHold);

  btn.addEventListener('click', () => {
    if (handledByPointer) {
      handledByPointer = false;
      return;
    }
    if (guardFollowerControl()) return;
    setBpm(state.bpm + delta);
  });
});

// Beats Stepper
beatsDecBtn.addEventListener('click', () => {
  if (guardFollowerControl()) return;
  setBeatsPerBar(state.beatsPerBar - 1);
});
beatsIncBtn.addEventListener('click', () => {
  if (guardFollowerControl()) return;
  setBeatsPerBar(state.beatsPerBar + 1);
});

// Quick Rhythm Buttons
quickRhythmButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (guardFollowerControl()) return;
    const patId = btn.dataset.pattern;
    state.patternId = patId;
    engine.setPattern(patId);
    renderPattern();
    renderSongBar();
    broadcastStateIfLeader(true);
  });
});

// Meter Presets
presetButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (guardFollowerControl()) return;
    const beats = Number(btn.dataset.beats);
    const pat = btn.dataset.pattern;
    const accents = btn.dataset.accents.split(',').map(Number);
    state.patternId = pat;
    engine.setPattern(pat);
    setBeatsPerBar(beats, accents);
    renderPattern();
    closeAllSheets();
  });
});

// Tap Tempo
let tapTimes = [];
let tapFlashTimer = null;

function handleTapTempo() {
  if (guardFollowerControl()) return;
  const now = performance.now();
  if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2000) {
    tapTimes = [];
  }
  tapTimes.push(now);
  if (tapTimes.length > 6) tapTimes.shift();

  tapBtn.classList.add('is-flash');
  clearTimeout(tapFlashTimer);
  tapFlashTimer = setTimeout(() => tapBtn.classList.remove('is-flash'), 105);

  if (tapTimes.length >= 2) {
    let sum = 0;
    for (let i = 1; i < tapTimes.length; i++) sum += tapTimes[i] - tapTimes[i - 1];
    const avgMs = sum / (tapTimes.length - 1);
    if (avgMs > 0) setBpm(Math.round(60000 / avgMs));
  }
}

tapBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  handleTapTempo();
});

// Play / Stop
playBtn.addEventListener('click', togglePlay);

// Active Song Bar Navigation
prevSongBtn.addEventListener('click', () => stepActiveSong(-1));
nextSongBtn.addEventListener('click', () => stepActiveSong(1));

saveSongBtn.addEventListener('click', updateActiveSong);
updateActiveSongBtn.addEventListener('click', updateActiveSong);

clearSongBtn.addEventListener('click', () => {
  confirmUnsavedSongChanges(() => {
    activeSongIndex = -1;
    renderSongBar();
    renderSetlistUI();
    broadcastStateIfLeader(true);
  });
});

  [mainMuteBtn, stageMuteBtn].forEach((btn) => {
    if (btn) {
      btn.addEventListener('click', () => {
        setTempMuted(!isTempMuted, { showFeedback: true });
      });
    }
  });

function triggerEasterEggFeedback(kind, hapticPattern) {
  triggerHapticPattern(hapticPattern);
  engine.unlockAudio();
  engine.ensureRunning(150).then((ok) => {
    if (ok) engine.playEasterEggFeedback(kind);
  });
}

  if (creditEasterEggTrigger) {
    const pulseCreditRow = () => {
      creditEasterEggTrigger.classList.remove('is-nudge');
      void creditEasterEggTrigger.offsetWidth;
      creditEasterEggTrigger.classList.add('is-nudge');
      setTimeout(() => creditEasterEggTrigger.classList.remove('is-nudge'), 180);
    };
    creditEasterEggTrigger.addEventListener('click', () => {
      creditTapCount += 1;
      clearTimeout(creditTapResetTimer);
      creditTapResetTimer = setTimeout(() => {
        creditTapCount = 0;
      }, 2000);
      if (creditTapCount >= 5 && creditTapCount < 7) {
        const nudgeKind = creditTapCount === 5 ? 'nudge5' : 'nudge6';
        pulseCreditRow();
        triggerEasterEggFeedback(nudgeKind, 45);
        showToast(t('toast.easterEggCountdown', { count: 7 - creditTapCount }), 900);
        return;
      }
      if (creditTapCount >= 7) {
        creditTapCount = 0;
        clearTimeout(creditTapResetTimer);
        pulseCreditRow();
        if (!easterEggUnlocked) {
          easterEggUnlocked = true;
          applyEasterEggState(true);
          renderStageCueMode();
          if (easterEggRow) {
            easterEggRow.classList.remove('is-easter-unlocked');
            void easterEggRow.offsetWidth;
            easterEggRow.classList.add('is-easter-unlocked');
          }
          triggerEasterEggFeedback('unlock', [80, 50, 120]);
          showToast(t('toast.easterEggUnlocked'), 2600);
        } else {
          const next = !easterEggEnabled;
          applyEasterEggState(next);
          renderStageCueMode();
          if (next) {
            triggerEasterEggFeedback('unlock', [65, 45, 90]);
          } else {
            triggerHapticPattern(35);
          }
          showToast(t(easterEggEnabled ? 'toast.easterEggOn' : 'toast.easterEggOff'), 2000);
        }
      }
    });
  }

  if (easterEggToggle) {
    easterEggToggle.addEventListener('change', (e) => {
      applyEasterEggState(e.target.checked);
      renderStageCueMode();
      if (easterEggEnabled) {
        triggerEasterEggFeedback('unlock', [65, 45, 90]);
      } else {
        triggerHapticPattern(35);
      }
      showToast(t(easterEggEnabled ? 'toast.easterEggOn' : 'toast.easterEggOff'), 1800);
    });
  }

  if (moreThemesToggleBtn) {
    moreThemesToggleBtn.addEventListener('click', () => {
      renderMoreThemesToggle(Boolean(moreThemesWrap?.hidden));
    });
  }

// Sound & Visual Settings
volumeSlider.addEventListener('input', (e) => {
  state.volume = Number(e.target.value);
  engine.setVolume(state.volume / 100);
  renderVolumeAndPower();
  savePreferences(state);
});

if (volumeReset100Btn) {
  volumeReset100Btn.addEventListener('click', () => {
    state.volume = 100;
    engine.setVolume(1);
    renderVolumeAndPower();
    savePreferences(state);
  });
}

accentPowerSlider.addEventListener('input', (e) => {
  state.accentPower = Number(e.target.value);
  engine.setAccentPower(state.accentPower / 100);
  renderVolumeAndPower();
  renderSongBar();
  savePreferences(state);
});

flashModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.flashMode = btn.dataset.flash;
    renderFlashMode();
    savePreferences(state);
  });
});

cueModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    setStageCueMode(btn.dataset.cueMode);
  });
});

if (langButtons && langButtons.length > 0) {
  langButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.language = btn.dataset.lang;
      applyLanguage(state.language);
      savePreferences(state);
    });
  });
}

cueLangButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    setStageCueLang(btn.dataset.cueLang);
  });
});

cueVoiceButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    setStageCueVoice(btn.dataset.cueVoice);
  });
});

if (previewCueBtn) {
  previewCueBtn.addEventListener('click', async () => {
    stopVerbalCues();
    ensureUnmutedForAudioAction();
    const token = previewCueToken;
    const cueLang = getResolvedStageCueLang();
    engine.unlockAudio();
    await engine.ensureRunning(260);
    await engine.preloadVoiceCues(state.stageCueVoice, cueLang);
    if (previewCueToken !== token) return;

    const beats = Math.max(2, Math.min(4, state.beatsPerBar || 4));
    const baseAt = (engine.audioCtx?.currentTime || 0) + 0.04;
    const stepSec = 0.44;
    // Preview unified cue cadence: "1, 2, 3, 4" then "Go, 2, 3, 4"
    for (let i = 0; i < beats; i++) {
      engine.scheduleVoiceCueNumber(i + 1, baseAt + i * stepSec, stepSec);
    }
    const bar2At = baseAt + beats * stepSec;
    engine.scheduleVoiceCueClip('go', bar2At, stepSec * 0.94);
    for (let i = 1; i < beats; i++) {
      engine.scheduleVoiceCueNumber(i + 1, bar2At + i * stepSec, stepSec);
    }
    const voiceLabel = state.stageCueVoice === 'male'
      ? t('settings.voiceMale')
      : t('settings.voiceFemale');
    const langLabel = cueLang === 'zh-HK'
      ? t('settings.voiceLangYue')
      : t('settings.voiceLangEn');
    showToast(t('toast.previewingCue', { lang: langLabel, voice: voiceLabel }), 2000);
  });
}

themeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    applyTheme(btn.dataset.theme);
    savePreferences(state);
    if (btn.dataset.theme === 'custom' && customSpectrumPanel) {
      requestAnimationFrame(() => {
        customSpectrumPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  });
});

function applySpectrumHsv(persist = false) {
  state.customAccent = hsvToHex(customHsv.h, customHsv.s, customHsv.v);
  applyTheme('custom');
  if (persist) {
    savePreferences(state);
  }
}

function attachSpectrumDrag(el, onUpdate) {
  if (!el) return;
  let dragging = false;
  let pointerId = null;

  const updateFromEvent = (e, persist) => {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    onUpdate(nx, ny, persist);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    dragging = true;
    pointerId = e.pointerId;
    el.setPointerCapture(pointerId);
    updateFromEvent(e, false);
  });

  el.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    updateFromEvent(e, false);
  });

  const finish = (e) => {
    if (!dragging) return;
    dragging = false;
    updateFromEvent(e, true);
    if (pointerId !== null) {
      try {
        el.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      pointerId = null;
    }
  };

  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
}

attachSpectrumDrag(spectrumPad, (nx, ny, persist) => {
  customHsv.s = nx * 100;
  customHsv.v = (1 - ny) * 100;
  applySpectrumHsv(persist);
});

attachSpectrumDrag(spectrumHueBar, (nx, _ny, persist) => {
  customHsv.h = Math.min(359.9, nx * 360);
  applySpectrumHsv(persist);
});

if (customThemeModeBtn) {
  customThemeModeBtn.addEventListener('click', () => {
    state.customThemeMode = state.customThemeMode === 'light' ? 'dark' : 'light';
    applyTheme('custom');
    savePreferences(state);
  });
}

wakeLockToggle.checked = state.keepAwake;
wakeLockToggle.addEventListener('change', () => {
  state.keepAwake = wakeLockToggle.checked;
  savePreferences(state);
  if (state.keepAwake && engine.isPlaying) requestWakeLock();
  else releaseWakeLock();
});

// Setlist Sheet Controls
setlistSelect.addEventListener('change', () => {
  const nextId = setlistSelect.value;
  const prevId = setlistStore.activeSetlistId;
  confirmUnsavedSongChanges(
    () => {
      setlistStore.activeSetlistId = nextId;
      activeSongIndex = -1;
      saveSetlistStore(setlistStore);
      renderSetlistUI();
      renderSongBar();
    },
    {
      onCancel: () => {
        setlistSelect.value = prevId;
      },
    }
  );
});

newSetlistBtn.addEventListener('click', () => {
  confirmUnsavedSongChanges(() => {
    const name = window.prompt(t('prompt.newSetlist'), t('band.newSetlistDefault'));
    if (!name || !name.trim()) return;
    const created = createSetlist(name.trim());
    setlistStore.setlists.push(created);
    setlistStore.activeSetlistId = created.id;
    activeSongIndex = -1;
    saveSetlistStore(setlistStore);
    renderSetlistUI();
    renderSongBar();
  });
});

renameSetlistBtn.addEventListener('click', () => {
  const sl = getActiveSetlist();
  if (!sl) return;
  const next = window.prompt(t('prompt.renameSetlist'), sl.name);
  if (!next || !next.trim()) return;
  sl.name = next.trim().slice(0, 48);
  saveSetlistStore(setlistStore);
  syncActiveSetlistIfLeader();
  renderSetlistUI();
  renderSongBar();
});

deleteSetlistBtn.addEventListener('click', () => {
  if (setlistStore.setlists.length <= 1) return;
  const sl = getActiveSetlist();
  confirmUnsavedSongChanges(() => {
    if (!window.confirm(t('confirm.deleteSetlist', { name: sl.name }))) return;
    setlistStore.setlists = setlistStore.setlists.filter((item) => item.id !== sl.id);
    setlistStore.activeSetlistId = setlistStore.setlists[0].id;
    activeSongIndex = -1;
    saveSetlistStore(setlistStore);
    renderSetlistUI();
    renderSongBar();
  });
});

addSongForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const sl = getActiveSetlist();
  if (!sl) return;
  const title = newSongTitleInput.value.trim() || t('band.songDefault', { n: sl.songs.length + 1 });
  const song = sanitizeSong({
    title,
    bpm: state.bpm,
    beatsPerBar: state.beatsPerBar,
    accents: state.accents.slice(),
    patternId: state.patternId,
    sound: state.sound,
    accentPower: state.accentPower,
  });
  sl.songs.push(song);
  activeSongIndex = sl.songs.length - 1;
  newSongTitleInput.value = '';
  saveSetlistStore(setlistStore);
  syncActiveSetlistIfLeader();
  renderSetlistUI();
  renderSongBar();
  showToast(t('toast.savedSong', { title: song.title }));
});

shareSetlistBtn.addEventListener('click', () => {
  const sl = getActiveSetlist();
  if (!sl || sl.songs.length === 0) {
    showToast(t('toast.addSongFirst'));
    return;
  }
  const url = buildSetlistShareUrl(sl);
  shareOrCopy(
    t('share.setlistTitle', { name: sl.name }),
    t('share.setlistText', { name: sl.name, n: sl.songs.length }),
    url
  );
});

exportSetlistBtn.addEventListener('click', () => {
  const sl = getActiveSetlist();
  if (!sl) return;
  const json = exportSetlistJson(sl);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sl.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'setlist'}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(t('toast.exportedJson'));
});

importSetlistBtn.addEventListener('click', () => importFileInput.click());
importFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  importFileInput.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = parseSetlistJson(text);
    if (!parsed) {
      showToast(t('toast.invalidJson'));
      return;
    }
    openImportModal(
      parsed,
      t('import.fileTitle'),
      `"${parsed.name}" (${t('import.songCount', { n: parsed.songs.length, s: parsed.songs.length === 1 ? '' : 's' })})`
    );
  } catch {
    showToast(t('toast.cantReadFile'));
  }
});

// Import Modal, Unsaved Changes Modal & TweetSync Guide Modal
cancelImportBtn.addEventListener('click', () => closeImportModal());
if (closeImportModalBtn) {
  closeImportModalBtn.addEventListener('click', () => closeImportModal());
}
confirmImportBtn.addEventListener('click', commitImportSetlist);

if (unsavedSaveBtn) {
  unsavedSaveBtn.addEventListener('click', () => {
    const proceed = pendingUnsavedProceed;
    updateActiveSong();
    closeUnsavedModal();
    if (typeof proceed === 'function') proceed({ saved: true });
  });
}
if (unsavedDiscardBtn) {
  unsavedDiscardBtn.addEventListener('click', () => {
    const proceed = pendingUnsavedProceed;
    closeUnsavedModal();
    if (typeof proceed === 'function') proceed({ saved: false });
  });
}
if (unsavedCancelBtn) {
  unsavedCancelBtn.addEventListener('click', () => closeUnsavedModal({ runCancel: true }));
}
if (closeUnsavedModalBtn) {
  closeUnsavedModalBtn.addEventListener('click', () => closeUnsavedModal({ runCancel: true }));
}
if (unsavedModalBackdrop) {
  unsavedModalBackdrop.addEventListener('click', (e) => {
    if (e.target === unsavedModalBackdrop) closeUnsavedModal({ runCancel: true });
  });
}

if (leaderActionPrimaryBtn) {
  leaderActionPrimaryBtn.addEventListener('click', () => closeLeaderActionModal('primary'));
}
if (leaderActionSecondaryBtn) {
  leaderActionSecondaryBtn.addEventListener('click', () => closeLeaderActionModal('secondary'));
}
if (leaderActionCloseBtn) {
  leaderActionCloseBtn.addEventListener('click', () => closeLeaderActionModal('cancel'));
}
if (leaderActionModalBackdrop) {
  leaderActionModalBackdrop.addEventListener('click', (e) => {
    if (e.target === leaderActionModalBackdrop) closeLeaderActionModal('cancel');
  });
}

if (tweetSyncHelpBtn) {
  tweetSyncHelpBtn.addEventListener('click', openTweetSyncGuide);
}
if (closeTweetGuideBtn) {
  closeTweetGuideBtn.addEventListener('click', () => closeTweetSyncGuide());
}
if (tweetGuideGotItBtn) {
  tweetGuideGotItBtn.addEventListener('click', () => closeTweetSyncGuide());
}
if (tweetGuideOpenSyncBtn) {
  tweetGuideOpenSyncBtn.addEventListener('click', () => {
    closeTweetTargetModal();
    closeTweetSyncGuide();
    openSyncSheet('calibrate');
  });
}
if (tweetSyncGuideBackdrop) {
  tweetSyncGuideBackdrop.addEventListener('click', (e) => {
    if (e.target === tweetSyncGuideBackdrop) closeTweetSyncGuide();
  });
}

// Band Sync Sheet Controls
syncNameInput.value = bandSync.displayName;
syncNameInput.addEventListener('change', () => {
  bandSync.setDisplayName(syncNameInput.value);
});

createRoomBtn.addEventListener('click', async () => {
  engine.unlockAudio();
  if (isTweetHelpTempRoom && bandSync.isConnected && bandSync.isLeader && bandSync.peers.size === 0) {
    isTweetHelpTempRoom = false;
    if (bandSync.roomCode) saveRecentRoomCode(bandSync.roomCode);
    isQrVisible = true;
    renderRoomQr(bandSync.roomCode);
    renderSyncUI(bandSync.getSnapshot());
    if (engine.isPlaying) emitLeaderStateNow();
    showToast(t('toast.roomCreated', { code: bandSync.roomCode }));
    return;
  }
  isTweetHelpTempRoom = false;
  const code = await bandSync.createRoom();
  if (bandSync.isConnected) {
    isQrVisible = true;
    renderRoomQr(bandSync.roomCode || code);
    if (engine.isPlaying) {
      emitLeaderStateNow();
    }
    showToast(t('toast.roomCreated', { code }));
  }
});

joinRoomForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await performJoinRoom(joinRoomInput.value, 'joined');
});

copyRoomLinkBtn.addEventListener('click', () => {
  if (!bandSync.roomCode) return;
  const url = getRoomInviteUrl(bandSync.roomCode);
  shareOrCopy(
    t('share.roomTitle', { code: bandSync.roomCode }),
    t('share.roomText', { code: bandSync.roomCode }),
    url
  );
});

leaveRoomBtn.addEventListener('click', () => {
  if (leaderBtCalPendingTargetId) {
    bandSync.sendLeaderBtCalCancel(leaderBtCalPendingTargetId);
  }
  leaderBtCalPendingTargetId = '';
  pendingLeaderBtTarget = null;
  leaderBtCalAssistRequest = null;
  isTweetHelpTempRoom = false;
  lastTweetHelpQrCode = '';
  bandSync.leaveRoom();
  setTempMuted(false);
  syncedSongTitle = '';
  postTweetReminderState = null;
  renderSongBar();
  showToast(t('toast.leftRoom'));
});

claimLeaderBtn.addEventListener('click', () => {
  leaderBtCalPendingTargetId = '';
  leaderBtCalAssistRequest = null;
  bandSync.claimLeadership();
  if (engine.isPlaying) {
    emitLeaderStateNow();
  }
  showToast(t('toast.nowLeader'));
});

pushSetlistRoomBtn.addEventListener('click', () => {
  const sl = getActiveSetlist();
  if (!sl || sl.songs.length === 0) {
    showToast(t('toast.emptySetlist'));
    return;
  }
  bandSync.pushSetlistToRoom(sl);
  showToast(t('toast.sentSetlist', { name: sl.name }));
});

function triggerResyncWithLeader() {
  bandSync.resyncNow();
  showToast(t('toast.resyncing'));
}

[resyncNowBtn, mainResyncBtn, stageResyncBtn].forEach((btn) => {
  if (btn) {
    btn.addEventListener('click', triggerResyncWithLeader);
  }
});

const TAP_CAL_INTERVAL_MS = 800; // 75 BPM: comfortable pulse & wide window for Bluetooth latency
const TAP_CAL_COUNTIN_BEATS = 4; // 1 bar 4/4 count-in before tapping begins
const TAP_CAL_TARGET_TAPS = 8;
const TAP_CAL_MAX_TAP_BEATS = 24;
const TAP_CAL_MAX_BEATS = TAP_CAL_COUNTIN_BEATS + TAP_CAL_MAX_TAP_BEATS;

function renderHelperModeUI(snap) {
  if (!tweetHelperPanel) return;
  tweetHelperPanel.hidden = !isTweetHelpHelperMode;
  if (!isTweetHelpHelperMode) return;

  const connected = snap.status === 'connected';
  const connecting = snap.status === 'connecting';

  if (helperNameInput && helperNameInput.value !== bandSync.displayName && document.activeElement !== helperNameInput) {
    helperNameInput.value = bandSync.displayName || '';
  }

  if (!connected) {
    if (helperDisconnectedBox) helperDisconnectedBox.hidden = false;
    if (helperConnectedBox) helperConnectedBox.hidden = true;
    const code = pendingHelperRoomCode || snap.roomCode || joinRoomInput?.value || '----';
    if (helperRoomCodeBadge) helperRoomCodeBadge.textContent = code;
    if (helperJoinBtn) {
      helperJoinBtn.disabled = connecting || code.length < 3;
      helperJoinBtn.textContent = connecting ? t('helper.joiningBtn') : t('helper.joinBtn');
    }
    return;
  }

  if (helperDisconnectedBox) helperDisconnectedBox.hidden = true;
  if (helperConnectedBox) helperConnectedBox.hidden = false;
  if (helperConnectedCode) helperConnectedCode.textContent = snap.roomCode || '----';

  const hasBtOrOffset = Boolean(
    snap.activeOffsetProfile ||
      Math.abs(snap.latencyOffsetMs) > 40 ||
      (detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel))
  );
  if (helperBtWarnBanner) helperBtWarnBanner.hidden = !hasBtOrOffset;

  if (helperDoneCard && helperDoneText) {
    helperDoneCard.hidden = !helperDoneMessage;
    if (helperDoneMessage) helperDoneText.textContent = helperDoneMessage;
  }

  const hasReq = Boolean(leaderBtCalAssistRequest);
  if (helperActionArea) helperActionArea.hidden = Boolean(helperDoneMessage && !hasReq);

  if (helperStartListenBtn) {
    helperStartListenBtn.disabled =
      !hasReq ||
      hasBtOrOffset ||
      isCalibrating ||
      tapCalState.active ||
      engine.isPlaying ||
      !snap.hasClockSync;
  }
  if (helperDeclineBtn) {
    helperDeclineBtn.hidden = !hasReq || isCalibrating;
    helperDeclineBtn.disabled = isCalibrating;
  }

  if (helperStatusNote && !isCalibrating) {
    if (snap.isLeader) {
      helperStatusNote.textContent = t('helper.isLeaderNote');
    } else if (!snap.hasActiveLeader) {
      helperStatusNote.textContent = t('helper.noHostNote');
    } else if (!snap.hasClockSync) {
      helperStatusNote.textContent = t('helper.clockSyncNote');
    } else if (hasReq) {
      helperStatusNote.textContent = leaderBtCalAssistRequest.targetName
        ? t('helper.readyToListenDeviceNote', {
            name: leaderBtCalAssistRequest.fromName || 'Band Leader',
            device: leaderBtCalAssistRequest.targetName,
          })
        : t('helper.readyToListenNote', {
            name: leaderBtCalAssistRequest.fromName || 'Band Leader',
          });
    } else if (helperDoneMessage) {
      helperStatusNote.textContent = '';
    } else {
      helperStatusNote.textContent = t('helper.waitingHostDeviceNote');
    }
  }
}

function renderTweetTargetPicker(snap) {
  if (!tweetTargetChipList) return;
  const profiles = snap.offsetProfiles || [];
  const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
  const matched = btDetected
    ? bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId)
    : null;

  const validValues = new Set();
  if (btDetected && !matched) validValues.add('__detected__');
  profiles.forEach((p) => validValues.add(p.id));
  validValues.add('__new__');

  if (!selectedTweetTargetValue || !validValues.has(selectedTweetTargetValue)) {
    if (matched) {
      selectedTweetTargetValue = matched.id;
    } else if (btDetected) {
      selectedTweetTargetValue = '__detected__';
    } else if (snap.activeOffsetProfile && validValues.has(snap.activeOffsetProfile.id)) {
      selectedTweetTargetValue = snap.activeOffsetProfile.id;
    } else if (profiles[0]) {
      selectedTweetTargetValue = profiles[0].id;
    } else {
      selectedTweetTargetValue = '__new__';
    }
  }

  tweetTargetChipList.innerHTML = '';

  const addChip = (val, labelHtml, isActive) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `profile-chip${isActive ? ' is-active' : ''}`;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(isActive));
    btn.innerHTML = labelHtml;
    btn.addEventListener('click', () => {
      selectedTweetTargetValue = val;
      renderTweetTargetPicker(bandSync.getSnapshot());
      if (val === '__new__') {
        tweetTargetCustomInput?.focus();
      }
    });
    tweetTargetChipList.appendChild(btn);
  };

  if (btDetected && !matched) {
    addChip(
      '__detected__',
      `<span>${escapeHtml(detectedOutputLabel)}</span><span class="profile-chip-link">${escapeHtml(t('band.targetDetectedBadge'))}</span>`,
      selectedTweetTargetValue === '__detected__'
    );
  }

  profiles.forEach((p) => {
    const sign = p.offsetMs > 0 ? '+' : '';
    const connBadge =
      matched && matched.id === p.id
        ? `<span class="profile-chip-link">${escapeHtml(t('band.targetConnectedTag'))}</span>`
        : '';
    addChip(
      p.id,
      `<span>${escapeHtml(p.name)}</span><span class="profile-chip-offset">${sign}${p.offsetMs}ms</span>${connBadge}`,
      selectedTweetTargetValue === p.id
    );
  });

  addChip(
    '__new__',
    `<span>${escapeHtml(t('band.targetNewCustomOpt'))}</span>`,
    selectedTweetTargetValue === '__new__'
  );

  const isCustomNew = selectedTweetTargetValue === '__new__';
  if (tweetTargetCustomRow) {
    tweetTargetCustomRow.hidden = !isCustomNew;
  }
  if (isCustomNew && tweetTargetCustomInput && !tweetTargetCustomInput.value.trim() && btDetected) {
    tweetTargetCustomInput.value = detectedOutputLabel;
  }
  if (tweetTargetPresetList) {
    tweetTargetPresetList.hidden = !isCustomNew;
    tweetTargetPresetList.innerHTML = '';
    if (isCustomNew) {
      const currentInputVal = (tweetTargetCustomInput?.value || '').trim().toLowerCase();
      BT_QUICK_NAME_PRESETS.forEach((presetName) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `tweet-target-preset-btn${currentInputVal === presetName.toLowerCase() ? ' is-active' : ''}`;
        chip.textContent = presetName;
        chip.disabled = isCalibrating;
        chip.addEventListener('click', () => {
          if (tweetTargetCustomInput) {
            tweetTargetCustomInput.value = presetName;
            tweetTargetCustomInput.focus();
          }
          renderTweetTargetPicker(bandSync.getSnapshot());
        });
        tweetTargetPresetList.appendChild(chip);
      });
    }
  }
  if (tweetTargetHint) {
    tweetTargetHint.textContent = btDetected
      ? t('band.targetDetectedHint', { label: detectedOutputLabel })
      : t('band.targetManualHint');
  }
  if (tweetDetectBtBtn) {
    tweetDetectBtBtn.disabled = isCalibrating;
  }
  if (tweetTargetCustomInput) {
    tweetTargetCustomInput.disabled = isCalibrating;
  }
}

function resolveSelectedTweetTarget(snap, { allowFallback = false } = {}) {
  const val = selectedTweetTargetValue || '__new__';
  const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
  const btHint = btDetected ? detectedOutputLabel : '';
  const btSink = btDetected ? detectedOutputSinkId : '';

  if (val === '__detected__' && btDetected) {
    return {
      profileId: '',
      name: detectedOutputLabel,
      deviceHint: btHint,
      sinkId: btSink,
    };
  }
  if (val === '__new__') {
    const customName = String(tweetTargetCustomInput?.value || '').trim();
    if (!customName) {
      if (!allowFallback) return null;
      return {
        profileId: '',
        name: btDetected ? detectedOutputLabel : 'Bluetooth',
        deviceHint: btHint,
        sinkId: btSink,
      };
    }
    return {
      profileId: '',
      name: customName,
      deviceHint: btHint,
      sinkId: btSink,
    };
  }
  const existing = (snap.offsetProfiles || []).find((p) => p.id === val);
  if (existing) {
    return {
      profileId: existing.id,
      name: existing.name,
      deviceHint: btHint || existing.deviceHint || '',
      sinkId: btSink || existing.sinkId || '',
    };
  }
  if (allowFallback) {
    return {
      profileId: '',
      name: btDetected ? detectedOutputLabel : 'Bluetooth',
      deviceHint: btHint,
      sinkId: btSink,
    };
  }
  return null;
}

function renderLeaderBtReminder(snap) {
  if (!leaderBtReminder || !leaderBtReminderText || !leaderBtActionBtn) return;
  delete leaderBtReminder.dataset.targetProfileId;
  if (
    snap.status !== 'connected' ||
    isCalibrating ||
    isTweetHelpTempRoom ||
    isTweetHelpHelperMode ||
    isSwitchBtReminderDismissed ||
    snap.activeOffsetProfile ||
    snap.latencyOffsetMs !== 0
  ) {
    leaderBtReminder.hidden = true;
    return;
  }

  const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
  if (btDetected) {
    const matched = bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId);
    if (matched) {
      leaderBtReminder.dataset.mode = 'switch-bt';
      leaderBtReminderText.textContent = t('cal.switchBtMsg', {
        label: detectedOutputLabel,
      });
      leaderBtActionBtn.textContent = t('cal.switchToBt');
      leaderBtReminder.hidden = false;
      return;
    }
    if (snap.isLeader && snap.peerCount > 0) {
      leaderBtReminder.dataset.mode = 'tweet-leader-bt';
      leaderBtReminderText.textContent = t('cal.uncalibratedBtMsg', {
        label: detectedOutputLabel,
      });
      leaderBtActionBtn.textContent = t('band.tweetSyncMyBtBtn');
      leaderBtReminder.hidden = false;
      return;
    }
    if (!snap.isLeader && snap.hasActiveLeader) {
      leaderBtReminder.dataset.mode = 'suggest-cal-follower';
      leaderBtReminderText.textContent = t('cal.uncalibratedBtFollowerMsg', {
        label: detectedOutputLabel,
      });
      leaderBtActionBtn.textContent = t('band.testArmBtAction');
      leaderBtReminder.hidden = false;
      return;
    }
  }

  const savedBt =
    (snap.offsetProfiles || []).find((p) => p.calibrated && p.offsetMs !== 0) ||
    (snap.offsetProfiles || []).find((p) => p.offsetMs !== 0) ||
    null;
  if (savedBt) {
    const sign = savedBt.offsetMs > 0 ? '+' : '';
    leaderBtReminder.dataset.mode = 'switch-saved-bt';
    leaderBtReminder.dataset.targetProfileId = savedBt.id;
    leaderBtReminderText.textContent = t('band.savedBtReadyHint', {
      name: savedBt.name,
      sign,
      ms: savedBt.offsetMs,
    });
    leaderBtActionBtn.textContent = t('band.switchProfileChip', {
      name: savedBt.name,
      sign,
      ms: savedBt.offsetMs,
    });
    leaderBtReminder.hidden = false;
    return;
  }

  if (snap.isLeader && snap.peerCount > 0) {
    leaderBtReminder.dataset.mode = 'suggest-cal-leader';
    leaderBtReminderText.textContent = t('band.suggestCalLeaderHint');
    leaderBtActionBtn.textContent = t('band.tweetSyncMyBtBtn');
    leaderBtReminder.hidden = false;
    return;
  }

  if (!snap.isLeader && snap.hasActiveLeader && snap.selfTweetSync?.status !== 'synced') {
    leaderBtReminder.dataset.mode = 'suggest-cal-follower';
    leaderBtReminderText.textContent = t('band.suggestCalFollowerHint');
    leaderBtActionBtn.textContent = t('band.testArmBtAction');
    leaderBtReminder.hidden = false;
    return;
  }

  leaderBtReminder.hidden = true;
}

function renderPostTweetReminder(snap) {
  if (!postTweetReminder || !postTweetReminderText || !postTweetActions) return;
  if (!postTweetReminderState || isCalibrating || snap.status !== 'connected') {
    postTweetReminder.hidden = true;
    return;
  }

  const profiles = snap.offsetProfiles || [];
  const activeProfile = snap.activeOffsetProfile;
  const activeName =
    postTweetReminderState.profileName || activeProfile?.name || t('band.directZeroLabel');
  const sign = (postTweetReminderState.offsetMs ?? 0) > 0 ? '+' : '';

  const isRoleSwitch =
    postTweetReminderState.mode === 'role-switch-leader' ||
    postTweetReminderState.mode === 'role-switch-follower';

  if (isRoleSwitch) {
    const noteVars = {
      name: activeName,
      sign,
      ms: postTweetReminderState.offsetMs ?? 0,
    };
    postTweetReminderText.textContent =
      postTweetReminderState.mode === 'role-switch-leader'
        ? t('band.roleSwitchLeaderNote', noteVars)
        : t('band.roleSwitchFollowerNote', noteVars);
  } else if (postTweetReminderState.role === 'leader' && postTweetReminderState.mode === 'leader-bt') {
    postTweetReminderText.textContent = t('band.leaderBtResultUpdated', {
      name: activeProfile?.name || activeName,
      sign,
      ms: postTweetReminderState.offsetMs ?? 0,
      matched: postTweetReminderState.matchedCount ?? 3,
      spread: postTweetReminderState.spreadMs ?? 0,
    });
  } else if (postTweetReminderState.role === 'leader') {
    postTweetReminderText.textContent = t('band.postLeaderBtReminder', {
      name: activeProfile?.name || activeName,
    });
  } else if (postTweetReminderState.mode === 'speaker') {
    postTweetReminderText.textContent = t('band.postFollowerSpkReminder', {
      sign,
      ms: postTweetReminderState.offsetMs ?? 0,
      name: activeName,
    });
  } else {
    postTweetReminderText.textContent = t('band.postFollowerBtReminder', {
      sign,
      ms: postTweetReminderState.offsetMs ?? 0,
      name: activeName,
    });
  }

  const isTempLeaderDone = Boolean(
    isTweetHelpTempRoom && postTweetReminderState.mode === 'leader-bt' && snap.status === 'connected'
  );
  postTweetReminder.classList.toggle(
    'leader-bt-reminder--done',
    postTweetReminderState.mode === 'leader-bt'
  );
  postTweetActions.innerHTML = '';
  if (postTweetDismissBtn) {
    postTweetDismissBtn.hidden = isTempLeaderDone;
  }
  if (isTempLeaderDone) {
    const closeTempBtn = document.createElement('button');
    closeTempBtn.type = 'button';
    closeTempBtn.className = 'small-action-btn';
    closeTempBtn.textContent = t('band.closeTempRoomDoneBtn');
    closeTempBtn.addEventListener('click', () => {
      postTweetReminderState = null;
      isTweetHelpTempRoom = false;
      lastTweetHelpQrCode = '';
      bandSync.leaveRoom();
      renderSyncUI(bandSync.getSnapshot());
      showToast(t('band.closedTempRoomToast'), 2400);
    });
    postTweetActions.appendChild(closeTempBtn);
  }
  if (isRoleSwitch && snap.activeOffsetProfile) {
    const zeroBtn = document.createElement('button');
    zeroBtn.type = 'button';
    zeroBtn.className = 'small-action-btn';
    zeroBtn.textContent = t('band.switchToZeroSpeakerBtn');
    zeroBtn.addEventListener('click', () => {
      postTweetReminderState = null;
      bandSync.setOffsetProfile('');
      if (bandSync.latencyOffsetMs !== 0) bandSync.setLatencyOffsetMs(0);
      applySinkForActiveProfile(bandSync.getSnapshot());
      showToast(t('toast.switchedToZeroSpeaker'), 2200);
    });
    postTweetActions.appendChild(zeroBtn);
  }
  const switchTargets = profiles.filter((p) => {
    if (p.id === snap.offsetProfile) return false;
    if (postTweetReminderState.mode === 'leader-bt') return false;
    if (isRoleSwitch) return false;
    return true;
  });

  switchTargets.slice(0, 3).forEach((profile) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'small-action-btn';
    const pSign = profile.offsetMs > 0 ? '+' : '';
    btn.textContent = t('band.switchProfileChip', {
      name: profile.name,
      sign: pSign,
      ms: profile.offsetMs,
    });
    btn.addEventListener('click', () => {
      postTweetReminderState = null;
      bandSync.setOffsetProfile(profile.id);
      showToast(
        t('band.switchedToProfileToast', {
          name: profile.name,
          sign: pSign,
          ms: profile.offsetMs,
        }),
        2400
      );
    });
    postTweetActions.appendChild(btn);
  });

  postTweetReminder.hidden = false;
}

function applySinkForActiveProfile(snap = bandSync.getSnapshot()) {
  if (isTemporarySinkOverride || !engine.supportsOutputRouting()) return;
  const activeProf = snap.activeOffsetProfile;
  const targetSink = activeProf?.sinkId || '';
  if (targetSink || engine.getOutputSinkId()) {
    engine.setOutputSinkId(targetSink);
  }
}

function renderOffsetProfilesUI(snap) {
  if (!offsetProfileGroup) return;
  const profiles = snap.offsetProfiles || [];
  const activeProfile = snap.activeOffsetProfile;

  offsetProfileGroup.innerHTML = '';
  if (profiles.length === 0) {
    const emptyHint = document.createElement('p');
    emptyHint.className = 'sync-note';
    emptyHint.textContent = t('band.noProfilesHint');
    offsetProfileGroup.appendChild(emptyHint);
  } else {
    profiles.forEach((profile) => {
      const isActive = profile.id === snap.offsetProfile;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `profile-chip${isActive ? ' is-active' : ''}`;
      btn.dataset.offsetProfile = profile.id;

      const sign = profile.offsetMs > 0 ? '+' : '';
      const linkBadge = profile.deviceHint ? '<span class="profile-chip-link">AUTO</span>' : '';
      btn.innerHTML = `<span>${escapeHtml(profile.name)}</span><span class="profile-chip-offset">${sign}${profile.offsetMs}ms</span>${linkBadge}`;
      btn.addEventListener('click', () => {
        postTweetReminderState = null;
        // Clicking the active profile chip again deselects it back to 0 ms Direct
        bandSync.setOffsetProfile(isActive ? '' : profile.id);
      });
      offsetProfileGroup.appendChild(btn);
    });
  }

  if (deselectProfileBtn) {
    deselectProfileBtn.hidden = !activeProfile && snap.latencyOffsetMs === 0;
  }

  const hasActiveProfile = Boolean(activeProfile);
  if (renameOffsetProfileBtn) renameOffsetProfileBtn.hidden = !hasActiveProfile;
  if (deleteOffsetProfileBtn) deleteOffsetProfileBtn.hidden = !hasActiveProfile;

  if (linkOutputDeviceBtn && outputDeviceDetectNote) {
    const canPickSink =
      engine.supportsOutputRouting() &&
      typeof navigator.mediaDevices?.selectAudioOutput === 'function';
    if (!hasActiveProfile) {
      linkOutputDeviceBtn.hidden = true;
      outputDeviceDetectNote.textContent = t('band.selectProfileToLink');
    } else if (detectedOutputLabel) {
      const normDetected = detectedOutputLabel.toLowerCase();
      const isLinkedHere = Boolean(
        (activeProfile?.sinkId &&
          detectedOutputSinkId &&
          detectedOutputSinkId !== 'default' &&
          activeProfile.sinkId === detectedOutputSinkId) ||
          (activeProfile?.deviceHint && activeProfile.deviceHint === normDetected)
      );
      linkOutputDeviceBtn.hidden = false;
      linkOutputDeviceBtn.textContent = isLinkedHere
        ? t('cal.unlinkOutput')
        : t('cal.linkOutput');
      const routingSuffix = engine.supportsOutputRouting()
        ? t('band.routingSuffix')
        : '';
      outputDeviceDetectNote.textContent = isLinkedHere
        ? t('band.detectedLinkedDesc', {
            label: detectedOutputLabel,
            name: activeProfile.name,
            suffix: routingSuffix,
          })
        : t('band.detectedUnlinkedDesc', {
            label: detectedOutputLabel,
            name: activeProfile.name,
            suffix: routingSuffix,
          });
    } else if (canPickSink) {
      linkOutputDeviceBtn.hidden = false;
      linkOutputDeviceBtn.textContent = activeProfile?.sinkId
        ? t('cal.changeOutput')
        : t('cal.pickOutput');
      outputDeviceDetectNote.textContent = activeProfile?.deviceHint
        ? t('band.linkedPickDesc', { hint: activeProfile.deviceHint })
        : t('band.pickOutputDesc');
    } else {
      linkOutputDeviceBtn.hidden = true;
      outputDeviceDetectNote.textContent = t('cal.noAutoDetect');
    }
  }

  renderAutoBtProfileBanner(snap);
}

function renderAutoBtProfileBanner(snap) {
  if (!autoBtProfileBanner || !autoBtProfileText) return;
  const outputKey = detectedOutputLabel ? `${detectedOutputSinkId}::${detectedOutputLabel}` : '';
  const isBt = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
  const matched = isBt
    ? bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId)
    : null;
  const canCreate = (snap.offsetProfiles || []).length < 8;
  const shouldShow =
    isBt &&
    !matched &&
    canCreate &&
    !isCalibrating &&
    !tapCalState.active &&
    dismissedAutoBtProfileKey !== outputKey;

  autoBtProfileBanner.hidden = !shouldShow;
  if (shouldShow) {
    autoBtProfileText.textContent = t('band.newBtAutoPrompt', {
      label: detectedOutputLabel,
    });
  }
}

async function refreshAudioOutputDetection({ autoSwitch = false } = {}) {
  const detected = await detectAudioOutputSnapshot();
  if (!detected.supported) {
    detectedOutputLabel = '';
    detectedOutputSinkId = '';
    detectedSpeakerSinkId = '';
    renderOffsetProfilesUI(bandSync.getSnapshot());
    return;
  }

  const nextLabel = detected.label;
  const nextSinkId = detected.sinkId;
  detectedOutputLabel = nextLabel;
  detectedOutputSinkId = nextSinkId;
  detectedSpeakerSinkId = detected.speakerSinkId;

  const outputKey = nextLabel ? `${nextSinkId}::${nextLabel}` : '';
  if (autoSwitch && outputKey && outputKey !== lastAutoMatchedOutputKey) {
    isSwitchBtReminderDismissed = false;
    const snapNow = bandSync.getSnapshot();
    const currentProfileId = snapNow.offsetProfile;
    const matched = bandSync.matchProfileForDevice(nextLabel, nextSinkId);
    if (matched && matched.id !== currentProfileId) {
      bandSync.setOffsetProfile(matched.id);
      showToast(t('band.detectedOutput', { name: matched.name }));
    } else if (
      !matched &&
      !isLikelyBluetoothLabel(nextLabel) &&
      snapNow.activeOffsetProfile &&
      (snapNow.activeOffsetProfile.deviceHint || snapNow.activeOffsetProfile.sinkId) &&
      !isCalibrating &&
      !leaderBtCalPendingTargetId
    ) {
      bandSync.setOffsetProfile('');
      showToast(t('band.detectedSpkSwitch', { label: nextLabel }), 2800);
    }
    lastAutoMatchedOutputKey = outputKey;
  } else if (!outputKey) {
    lastAutoMatchedOutputKey = '';
  }

  const snapAfterDetect = bandSync.getSnapshot();
  renderOffsetProfilesUI(snapAfterDetect);
  if (tweetTargetModalBackdrop && !tweetTargetModalBackdrop.hidden) {
    renderTweetTargetPicker(snapAfterDetect);
  }
}

if (navigator.mediaDevices?.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    refreshAudioOutputDetection({ autoSwitch: true });
  });
}
window.addEventListener('focus', () => {
  refreshAudioOutputDetection({ autoSwitch: true });
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    refreshAudioOutputDetection({ autoSwitch: true });
  }
});

if (addOffsetProfileBtn) {
  addOffsetProfileBtn.addEventListener('click', () => {
    const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
    const suggestion = btDetected ? detectedOutputLabel : t('band.airpodsSuggestion');
    const name = window.prompt(t('prompt.newProfile'), suggestion);
    if (!name || !name.trim()) return;
    const created = bandSync.addOffsetProfile(
      name,
      bandSync.latencyOffsetMs,
      btDetected ? detectedOutputLabel : '',
      btDetected ? detectedOutputSinkId : ''
    );
    if (!created) {
      showToast(t('band.maxProfiles'));
      return;
    }
    showToast(t('band.createdProfile', { name: created.name }));
  });
}

if (deselectProfileBtn) {
  deselectProfileBtn.addEventListener('click', () => {
    postTweetReminderState = null;
    bandSync.setOffsetProfile('');
    if (bandSync.latencyOffsetMs !== 0) {
      bandSync.setLatencyOffsetMs(0);
    }
  });
}

if (renameOffsetProfileBtn) {
  renameOffsetProfileBtn.addEventListener('click', () => {
    const active = bandSync.getSnapshot().activeOffsetProfile;
    if (!active) return;
    const next = window.prompt(t('prompt.renameProfile'), active.name);
    if (!next || !next.trim()) return;
    bandSync.renameOffsetProfile(active.id, next);
    showToast(t('toast.renamedTo', { title: next.trim() }));
  });
}

if (deleteOffsetProfileBtn) {
  deleteOffsetProfileBtn.addEventListener('click', () => {
    const active = bandSync.getSnapshot().activeOffsetProfile;
    if (!active) return;
    if (!window.confirm(t('confirm.deleteProfile', { name: active.name }))) return;
    bandSync.deleteOffsetProfile(active.id);
    showToast(t('band.deletedProfile', { name: active.name }));
  });
}

if (autoBtProfileCreateBtn) {
  autoBtProfileCreateBtn.addEventListener('click', () => {
    if (!detectedOutputLabel) return;
    const { profile } = bandSync.upsertAutoBtProfile({
      name: detectedOutputLabel,
      offsetMs: 0,
      deviceHint: detectedOutputLabel,
      sinkId: detectedOutputSinkId,
      calibrated: false,
    });
    showToast(t('band.createdProfile', { name: profile.name }), 2400);
    setSecondaryCalOpen(true, { scroll: false });
    startTapCalibration();
  });
}

if (autoBtProfileDismissBtn) {
  autoBtProfileDismissBtn.addEventListener('click', () => {
    dismissedAutoBtProfileKey = detectedOutputLabel
      ? `${detectedOutputSinkId}::${detectedOutputLabel}`
      : '';
    if (autoBtProfileBanner) autoBtProfileBanner.hidden = true;
  });
}

if (linkOutputDeviceBtn) {
  linkOutputDeviceBtn.addEventListener('click', async () => {
    const active = bandSync.getSnapshot().activeOffsetProfile;
    if (!active) return;

    if (
      !detectedOutputLabel &&
      engine.supportsOutputRouting() &&
      typeof navigator.mediaDevices?.selectAudioOutput === 'function'
    ) {
      try {
        const picked = await navigator.mediaDevices.selectAudioOutput();
        if (!picked) return;
        const pickedLabel = cleanAudioOutputLabel(picked.label) || t('band.selectedOutput');
        bandSync.bindDeviceHintToActiveProfile(pickedLabel, picked.deviceId || '');
        await engine.setOutputSinkId(picked.deviceId || '');
        showToast(t('band.linkedRouted', { label: pickedLabel, name: active.name }));
      } catch {
        // User cancelled output selection
      }
      return;
    }

    if (!detectedOutputLabel) return;
    const normDetected = detectedOutputLabel.toLowerCase();
    const isLinkedHere = Boolean(
      (active.sinkId &&
        detectedOutputSinkId &&
        detectedOutputSinkId !== 'default' &&
        active.sinkId === detectedOutputSinkId) ||
        (active.deviceHint && active.deviceHint === normDetected)
    );
    bandSync.bindDeviceHintToActiveProfile(
      isLinkedHere ? '' : detectedOutputLabel,
      isLinkedHere ? '' : detectedOutputSinkId
    );
    if (!isLinkedHere && engine.supportsOutputRouting() && detectedOutputSinkId) {
      await engine.setOutputSinkId(detectedOutputSinkId);
    }
    showToast(
      isLinkedHere
        ? t('band.unlinkedOutput', { label: detectedOutputLabel })
        : t('band.linkedOutput', { label: detectedOutputLabel, name: active.name })
    );
  });
}

function renderTapCalDots(filledCount) {
  if (!tapCalDots) return;
  tapCalDots.innerHTML = '';
  for (let i = 0; i < TAP_CAL_TARGET_TAPS; i++) {
    const dot = document.createElement('span');
    dot.className = `tap-cal-dot${i < filledCount ? ' is-filled' : ''}`;
    tapCalDots.appendChild(dot);
  }
}

function stopTapCalibration({ cancelled = false } = {}) {
  if (tapCalState.timerId !== null) {
    clearInterval(tapCalState.timerId);
    tapCalState.timerId = null;
  }
  if (tapCalState.rafId !== null) {
    cancelAnimationFrame(tapCalState.rafId);
    tapCalState.rafId = null;
  }
  tapCalState.active = false;
  tapCalState.lastCountInBeat = -1;
  tapCalState.countInDone = false;
  tapCalState.matchedBeatIndices.clear();
  if (tapCalPanel) tapCalPanel.hidden = true;
  if (tapCalLiveEst) {
    tapCalLiveEst.hidden = true;
    tapCalLiveEst.textContent = '—';
  }
  if (tapCalPad) {
    tapCalPad.classList.add('is-countin');
    tapCalPad.classList.remove('is-pressed');
    tapCalPad.textContent = t('band.listen');
  }
  if (tapCalBtn) {
    tapCalBtn.hidden = false;
    tapCalBtn.disabled = isCalibrating;
  }
  if (cancelled && tapCalStatus) {
    tapCalStatus.textContent = t('cal.tapCancelled');
  }
}

function computeMedianAndSpread(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const spread = Math.round(sorted[sorted.length - 1] - sorted[0]);
  return { median, spread };
}

function computeRobustChirpDelay(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 3 || sorted[sorted.length - 1] - sorted[0] <= 55) {
    return computeMedianAndSpread(sorted);
  }
  const lowSpan = sorted[1] - sorted[0];
  const highSpan = sorted[2] - sorted[1];
  const bestPair = lowSpan <= highSpan ? [sorted[0], sorted[1]] : [sorted[1], sorted[2]];
  return computeMedianAndSpread(bestPair);
}

function computeFilteredMedianAndSpread(values, maxDeviationMs = 85) {
  if (values.length === 0) return { median: 0, spread: 0, usedCount: 0 };
  const initial = computeMedianAndSpread(values);
  const filtered = values.filter((v) => Math.abs(v - initial.median) <= maxDeviationMs);
  const active = filtered.length >= 4 ? filtered : values;
  const result = computeMedianAndSpread(active);
  return { ...result, usedCount: active.length };
}

async function startTapCalibration() {
  if (tapCalState.active || isCalibrating) return;
  if (engine.isPlaying || bandSync.isLeaderPlaying) {
    if (!bandSync.isConnected && engine.isPlaying) {
      engine.stop();
      releaseWakeLock();
      renderPlayState();
    } else {
      showToast(t('cal.stopFirst'));
      return;
    }
  }
  stopSyncCheckSequence();
  stopTapTestSequence();
  ensureUnmutedForAudioAction();

  engine.unlockAudio();
  await engine.ensureRunning(150);

  const startPerfMs = performance.now() + 450;
  tapCalState.active = true;
  tapCalState.lastCountInBeat = -1;
  tapCalState.countInDone = false;
  tapCalState.startPerfMs = startPerfMs;
  tapCalState.scheduledCount = 0;
  tapCalState.beatPerfTimes = Array.from(
    { length: TAP_CAL_MAX_BEATS },
    (_, i) => startPerfMs + i * TAP_CAL_INTERVAL_MS
  );
  tapCalState.tapErrorsMs = [];
  tapCalState.matchedBeatIndices = new Set();

  renderTapCalDots(0);
  if (tapCalLiveEst) {
    tapCalLiveEst.hidden = true;
    tapCalLiveEst.textContent = '—';
  }
  if (tapCalBtn) tapCalBtn.hidden = true;
  if (tapCalPanel) tapCalPanel.hidden = false;
  if (tapCalPad) {
    tapCalPad.classList.add('is-countin');
    tapCalPad.textContent = t('cal.listenCount', { n: TAP_CAL_COUNTIN_BEATS });
  }
  if (tapCalStatus) {
    tapCalStatus.textContent = t('cal.countInListen', { beat: 1, total: TAP_CAL_COUNTIN_BEATS });
  }
  if (tapCalPanel || tapCalCard) {
    requestAnimationFrame(() => {
      (tapCalPanel || tapCalCard).scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  const countInDurationMs = TAP_CAL_COUNTIN_BEATS * TAP_CAL_INTERVAL_MS;
  const updateTapCalCountIn = () => {
    if (!tapCalState.active || tapCalState.countInDone) return;
    const elapsedMs = performance.now() - tapCalState.startPerfMs;
    if (elapsedMs >= countInDurationMs) {
      tapCalState.countInDone = true;
      tapCalState.rafId = null;
      if (tapCalPad) {
        tapCalPad.classList.remove('is-countin');
        tapCalPad.textContent = t('cal.tapWithSound');
      }
      if (tapCalStatus) {
        tapCalStatus.textContent = t('cal.tapProgress', {
          cur: tapCalState.tapErrorsMs.length,
          total: TAP_CAL_TARGET_TAPS,
        });
      }
      return;
    }
    if (elapsedMs >= 0) {
      const beatIdx = Math.min(
        TAP_CAL_COUNTIN_BEATS - 1,
        Math.floor(elapsedMs / TAP_CAL_INTERVAL_MS)
      );
      if (beatIdx !== tapCalState.lastCountInBeat) {
        tapCalState.lastCountInBeat = beatIdx;
        const remaining = TAP_CAL_COUNTIN_BEATS - beatIdx;
        if (tapCalPad) tapCalPad.textContent = t('cal.listenCount', { n: remaining });
        if (tapCalStatus) {
          tapCalStatus.textContent = t('cal.countInListen', {
            beat: beatIdx + 1,
            total: TAP_CAL_COUNTIN_BEATS,
          });
        }
      }
    }
    tapCalState.rafId = requestAnimationFrame(updateTapCalCountIn);
  };
  tapCalState.rafId = requestAnimationFrame(updateTapCalCountIn);

  const scheduleDueBeats = () => {
    if (!tapCalState.active) return;
    const now = performance.now();

    while (
      tapCalState.scheduledCount < TAP_CAL_MAX_BEATS &&
      tapCalState.beatPerfTimes[tapCalState.scheduledCount] <= now + 180
    ) {
      const idx = tapCalState.scheduledCount;
      const isAccent = idx % 4 === 0;
      engine.scheduleCalibrationBeat(tapCalState.beatPerfTimes[idx], isAccent);
      tapCalState.scheduledCount += 1;
    }

    const lastBeatMs = tapCalState.beatPerfTimes[TAP_CAL_MAX_BEATS - 1];
    if (now > lastBeatMs + 480) {
      stopTapCalibration({ cancelled: true });
      if (tapCalResult) {
        tapCalResult.textContent = t('cal.timedOut', { total: TAP_CAL_TARGET_TAPS });
      }
      showToast(t('cal.timedOutToast'));
    }
  };

  scheduleDueBeats();
  tapCalState.timerId = setInterval(scheduleDueBeats, 60);
}

function recordTapCalTap(tapPerfMs) {
  if (!tapCalState.active) return;

  const firstTapBeatMs = tapCalState.beatPerfTimes[TAP_CAL_COUNTIN_BEATS];
  if (tapPerfMs < firstTapBeatMs - 160) {
    if (tapCalStatus) {
      tapCalStatus.textContent = t('cal.startAfter4');
    }
    return;
  }

  // Asymmetric window [-160ms, +620ms] at 800ms interval prevents wraparound even on heavy Bluetooth latency
  let bestIdx = -1;
  let bestDiff = 0;
  for (let i = TAP_CAL_COUNTIN_BEATS; i < TAP_CAL_MAX_BEATS; i++) {
    const diff = tapPerfMs - tapCalState.beatPerfTimes[i];
    if (diff >= -160 && diff <= 620) {
      bestIdx = i;
      bestDiff = diff;
      break;
    }
  }

  if (bestIdx === -1 || tapCalState.matchedBeatIndices.has(bestIdx)) {
    return;
  }

  tapCalState.matchedBeatIndices.add(bestIdx);
  tapCalState.tapErrorsMs.push(bestDiff);
  const count = tapCalState.tapErrorsMs.length;
  renderTapCalDots(count);

  if (count >= 2 && tapCalLiveEst) {
    const { median } = computeFilteredMedianAndSpread(tapCalState.tapErrorsMs);
    const est = Math.max(-450, Math.min(450, Math.round(-median)));
    tapCalLiveEst.hidden = false;
    tapCalLiveEst.textContent = `~ ${est > 0 ? '+' : ''}${est} ms`;
  }

  if (tapCalStatus) {
    tapCalStatus.textContent = t('cal.tapProgress', {
      cur: count,
      total: TAP_CAL_TARGET_TAPS,
    });
  }

  if (count >= TAP_CAL_TARGET_TAPS) {
    const { median, spread, usedCount } = computeFilteredMedianAndSpread(tapCalState.tapErrorsMs);
    const finalOffset = Math.max(-450, Math.min(450, Math.round(-median)));
    const activeName = bandSync.getSnapshot().activeOffsetProfile?.name || t('band.profileDefault');

    stopTapCalibration();
    if (bandSync.getSnapshot().activeOffsetProfile) {
      markLeaderBtCalibrated();
    }
    bandSync.setLatencyOffsetMs(finalOffset);
    bandSync.setTweetSyncStatus({
      status: 'synced',
      offsetMs: finalOffset,
      mode: 'tap',
    });

    const sign = finalOffset > 0 ? '+' : '';
    const outlierNote =
      usedCount < TAP_CAL_TARGET_TAPS ? ` (${usedCount}/${TAP_CAL_TARGET_TAPS})` : '';
    if (tapCalResult) {
      tapCalResult.textContent = t('cal.calibratedMsg', {
        name: activeName,
        sign,
        ms: finalOffset,
        note: outlierNote,
        spread,
      });
    }
    showToast(t('cal.calibratedToast', { name: activeName, sign, ms: finalOffset }));
  }
}

function handleTapCalPadDown(e) {
  e.preventDefault();
  const tapPerfMs = performance.now();
  if (tapCalPad) tapCalPad.classList.add('is-pressed');
  recordTapCalTap(tapPerfMs);
}

function setSecondaryCalOpen(nextOpen, { scroll = true } = {}) {
  if (!secondaryCalDetails || !secondaryCalBody || !secondaryCalToggleBtn) return;
  secondaryCalDetails.classList.toggle('is-open', nextOpen);
  secondaryCalBody.hidden = !nextOpen;
  secondaryCalToggleBtn.setAttribute('aria-expanded', String(nextOpen));
  if (nextOpen && scroll) {
    requestAnimationFrame(() => {
      secondaryCalDetails.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }
}

if (secondaryCalToggleBtn && secondaryCalDetails && secondaryCalBody) {
  secondaryCalToggleBtn.addEventListener('click', () => {
    setSecondaryCalOpen(secondaryCalBody.hidden);
  });
}

if (leaderBtActionBtn && leaderBtReminder) {
  /** Switch to a saved Bluetooth profile, route its sink if bound, and confirm via toast. */
  const activateReminderProfile = (profile, toastText) => {
    if (!profile) return;
    bandSync.setOffsetProfile(profile.id);
    applySinkForActiveProfile(bandSync.getSnapshot());
    showToast(toastText, 2400);
  };

  leaderBtActionBtn.addEventListener('click', () => {
    const mode = leaderBtReminder.dataset.mode;
    if (mode === 'switch-bt') {
      const matched = detectedOutputLabel
        ? bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId)
        : null;
      activateReminderProfile(matched, t('band.switchedToBt'));
    } else if (mode === 'switch-saved-bt') {
      const targetId = leaderBtReminder.dataset.targetProfileId;
      const snapNow = bandSync.getSnapshot();
      const target = (snapNow.offsetProfiles || []).find((p) => p.id === targetId);
      if (target) {
        const pSign = target.offsetMs > 0 ? '+' : '';
        activateReminderProfile(
          target,
          t('band.switchedToProfileToast', {
            name: target.name,
            sign: pSign,
            ms: target.offsetMs,
          })
        );
      }
    } else if (mode === 'tweet-leader-bt' || mode === 'suggest-cal-leader') {
      leaderTweetMode = 'leader-bt';
      if (btAutoCalStatus) btAutoCalStatus.dataset.calibrated = '0';
      renderSyncUI(bandSync.getSnapshot());
      btAutoCalCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (mode === 'suggest-cal-follower') {
      btAutoCalCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      btArmTestBtn?.click();
    } else {
      setSecondaryCalOpen(true, { scroll: false });
      startTapCalibration();
    }
  });
}

if (postTweetDismissBtn) {
  postTweetDismissBtn.addEventListener('click', () => {
    postTweetReminderState = null;
    renderPostTweetReminder(bandSync.getSnapshot());
  });
}

if (leaderBtDismissBtn) {
  leaderBtDismissBtn.addEventListener('click', () => {
    isSwitchBtReminderDismissed = true;
    renderLeaderBtReminder(bandSync.getSnapshot());
  });
}

if (tapCalBtn) {
  tapCalBtn.addEventListener('click', startTapCalibration);
}
if (tapCalTestBtn) {
  tapCalTestBtn.addEventListener('click', playTapTestSequence);
}
if (tapCalCancelBtn) {
  tapCalCancelBtn.addEventListener('click', () => stopTapCalibration({ cancelled: true }));
}
if (tapCalPad) {
  tapCalPad.addEventListener('pointerdown', handleTapCalPadDown);
  const clearPressed = () => tapCalPad.classList.remove('is-pressed');
  tapCalPad.addEventListener('pointerup', clearPressed);
  tapCalPad.addEventListener('pointercancel', clearPressed);
  tapCalPad.addEventListener('pointerleave', clearPressed);
}

syncOffsetSlider.addEventListener('input', (e) => {
  const nextVal = Number(e.target.value);
  if (bandSync.getSnapshot().activeOffsetProfile && nextVal !== 0) {
    markLeaderBtCalibrated();
  }
  bandSync.setLatencyOffsetMs(nextVal);
});

resetOffsetBtn.addEventListener('click', () => {
  bandSync.setLatencyOffsetMs(0);
});

offsetNudgeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const delta = Number(btn.dataset.offsetDelta || 0);
    if (bandSync.getSnapshot().activeOffsetProfile) {
      markLeaderBtCalibrated();
    }
    bandSync.setLatencyOffsetMs(bandSync.latencyOffsetMs + delta);
  });
});

// Strict detection first, then a relaxed pass (quiet earbuds such as AirPods)
function detectChirpAdaptive(chunks, sampleRate, startMs, endMs, noiseRms = 0) {
  const strict = detectChirpOnsetCrossCorr(chunks, sampleRate, startMs, endMs, noiseRms);
  if (strict !== null) return strict;
  return detectChirpOnsetCrossCorr(chunks, sampleRate, startMs, endMs, noiseRms, { relaxed: true });
}

function levelToDb(v) {
  return v > 0 ? Math.round(20 * Math.log10(v)) : -99;
}

async function beginMicCaptureWithAmbient() {
  const recorder = await engine.startMicCapture();
  const ambientStart = performance.now();
  await new Promise((r) => setTimeout(r, 340));
  const ambientEnd = performance.now();
  return { recorder, ambientStart, ambientEnd };
}

async function runLeaderBtCalibration(overridePeerId = null) {
  if (isCalibrating) return;
  stopMicLevelTest();
  if (!bandSync.isConnected || !bandSync.isLeader || bandSync.peers.size === 0) {
    showToast(t('cal.connectFirst'));
    return;
  }
  if (engine.isPlaying || bandSync.isLeaderPlaying) {
    showToast(t('cal.stopFirst'));
    return;
  }

  // Safeguard: Leader phone must use its own speaker + mic (Bluetooth on Leader triggers A2DP->HFP skew)
  await refreshAudioOutputDetection({ autoSwitch: false });
  const snap = bandSync.getSnapshot();
  const targetSpeakerSink = detectedSpeakerSinkId || '';
  let autoSwitchedFromProfileId = '';
  let prevRawOffsetMs = null;
  let prevSinkId = '';

  if (
    engine.supportsOutputRouting() &&
    targetSpeakerSink &&
    (Boolean(snap.activeOffsetProfile) || (detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel)))
  ) {
    prevSinkId = engine.getOutputSinkId();
    autoSwitchedFromProfileId = snap.offsetProfile || '';
    if (!autoSwitchedFromProfileId && bandSync.latencyOffsetMs !== 0) {
      prevRawOffsetMs = bandSync.latencyOffsetMs;
    }
    isTemporarySinkOverride = true;
    const routed = await engine.setOutputSinkId(targetSpeakerSink);
    if (routed.ok) {
      bandSync.setOffsetProfile('');
      if (bandSync.latencyOffsetMs !== 0) bandSync.setLatencyOffsetMs(0);
      showToast(t('band.autoSwitchedLeaderSpk'), 2200);
    } else {
      isTemporarySinkOverride = false;
      autoSwitchedFromProfileId = '';
      prevRawOffsetMs = null;
    }
  }

  const snapAfterRoute = bandSync.getSnapshot();
  if (!isTemporarySinkOverride && detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel)) {
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '0';
      btAutoCalStatus.textContent = t('band.btOffLeaderDesc', { label: detectedOutputLabel });
    }
    showToast(t('band.btOffLeaderToast'), 3000);
    return;
  }
  if (snapAfterRoute.activeOffsetProfile || Math.abs(bandSync.latencyOffsetMs) > 40) {
    // Temporarily switch to 0 ms baseline for TweetSync and restore automatically afterward.
    if (!autoSwitchedFromProfileId && snapAfterRoute.offsetProfile) {
      autoSwitchedFromProfileId = snapAfterRoute.offsetProfile;
    } else if (!autoSwitchedFromProfileId && bandSync.latencyOffsetMs !== 0) {
      prevRawOffsetMs = bandSync.latencyOffsetMs;
    }
    bandSync.setOffsetProfile('');
    if (bandSync.latencyOffsetMs !== 0) bandSync.setLatencyOffsetMs(0);
  }

  stopSyncCheckSequence();
  stopTapTestSequence();

  const selectedPeerVal =
    typeof overridePeerId === 'string' && overridePeerId
      ? overridePeerId
      : btCalPeerSelect?.value || '';
  const allPeers = Array.from(bandSync.peers.values());
  let targets = [];
  if (allPeers.length > 1 && selectedPeerVal === '__all__') {
    targets = allPeers.slice(0, MAX_BT_BATCH_PEERS);
  } else {
    const picked =
      allPeers.find((p) => p.id === selectedPeerVal) || allPeers[0];
    if (picked) targets = [picked];
  }
  if (targets.length === 0) return;

  const tweetMode = 'bt';
  const isSpeakerMode = false;

  isCalibrating = true;
  btCalActiveTargetCount = targets.length;
  btCalErrorMap = new Map();
  if (btAutoCalBtn) btAutoCalBtn.disabled = true;
  if (btAutoCalStatus) {
    btAutoCalStatus.dataset.calibrated = '0';
    btAutoCalStatus.textContent = isSpeakerMode
      ? targets.length > 1
        ? t('band.openMicSpkBatch', { n: targets.length })
        : t('band.openMicSpkOne', { name: targets[0].name })
      : targets.length > 1
      ? t('band.openMicBtBatch', { n: targets.length })
      : t('band.openMicBtOne', { name: targets[0].name });
  }
  engine.unlockAudio();

  let recorder = null;
  let progressTimer = null;
  try {
    const cap = await beginMicCaptureWithAmbient();
    recorder = cap.recorder;
    const { ambientStart, ambientEnd } = cap;

    const baseMasterMs = performance.now() + 1150;
    const plan = buildLeaderBtBatchSchedule(targets, baseMasterMs);
    const leaderOffsetMs = bandSync.latencyOffsetMs;

    plan.targetPlans.forEach((tp) => {
      bandSync.sendBtCalibrationChirps(tp.id, tp.times, tweetMode);
    });
    plan.leaderTimes.forEach((t) => engine.scheduleCalibrationChirp(t + leaderOffsetMs));

    const updateProgressText = () => {
      if (!btAutoCalStatus) return;
      const now = performance.now();
      if (!plan.isBatch) {
        btAutoCalStatus.textContent = isSpeakerMode
          ? t('band.listenSpkOne', { name: targets[0].name })
          : t('band.listenBtOne', { name: targets[0].name });
        return;
      }
      if (now < plan.leaderTimes[2] + 500) {
        btAutoCalStatus.textContent = t('band.listenLeaderRef', { total: targets.length + 1 });
        return;
      }
      for (let i = 0; i < plan.targetPlans.length; i++) {
        const tp = plan.targetPlans[i];
        if (now <= tp.times[2] + 520) {
          btAutoCalStatus.textContent = t('band.listenPeerIdx', {
            name: tp.name,
            idx: i + 2,
            total: targets.length + 1,
          });
          return;
        }
      }
      btAutoCalStatus.textContent = isSpeakerMode
        ? t('band.analyzingSpk')
        : t('band.analyzingBt');
    };
    updateProgressText();
    if (plan.isBatch) {
      progressTimer = setInterval(updateProgressText, 350);
    }

    btCalAbortReason = '';
    const waitMs = Math.max(450, plan.waitUntilMs - performance.now());
    await new Promise((resolve) => {
      const tid = setTimeout(() => {
        btCalAbortFn = null;
        resolve();
      }, waitMs);
      btCalAbortFn = () => {
        clearTimeout(tid);
        btCalAbortFn = null;
        resolve();
      };
    });
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }

    if (btCalAbortReason) {
      recorder.stop();
      recorder = null;
      btCalErrorMap.forEach((reason, id) => {
        bandSync.reportPeerTweetSync(id, { status: 'failed', mode: tweetMode, reason });
      });
      if (btAutoCalStatus) {
        btAutoCalStatus.textContent = btCalAbortReason;
      }
      showToast(btCalAbortReason, 3500);
      return;
    }

    const chunks = recorder.getChunks();
    const sampleRate = recorder.sampleRate;
    recorder.stop();
    recorder = null;

    const noiseRms = computeAmbientRms(chunks, sampleRate, ambientStart + 40, ambientEnd);
    const leaderDelays = [];
    for (const lt of plan.leaderTimes) {
      const heardL = detectChirpAdaptive(chunks, sampleRate, lt - 60, lt + 420, noiseRms);
      if (heardL !== null) {
        leaderDelays.push(heardL - lt);
      }
    }

    if (leaderDelays.length < 2) {
      targets.forEach((tp) => {
        bandSync.reportPeerTweetSync(tp.id, {
          status: 'failed',
          mode: tweetMode,
          reason: btCalErrorMap.get(tp.id) || 'leader-quiet',
        });
      });
      bandSync.setTweetSyncStatus({
        status: 'failed',
        offsetMs: bandSync.latencyOffsetMs,
        mode: tweetMode,
        reason: 'leader-quiet',
      });
      if (btAutoCalStatus) {
        btAutoCalStatus.textContent = t('band.leaderClicksQuiet');
      }
      showToast(t('band.leaderClicksQuietToast'));
      return;
    }

    const { median: leaderMedianDelay, spread: leaderSpread } = computeRobustChirpDelay(leaderDelays);
    const summaryParts = [];
    let calibratedCount = 0;

    for (const tp of plan.targetPlans) {
      if (btCalErrorMap.has(tp.id)) {
        const errTxt = btCalErrorMap.get(tp.id);
        bandSync.reportPeerTweetSync(tp.id, {
          status: 'failed',
          mode: tweetMode,
          reason: errTxt,
        });
        summaryParts.push(`${tp.name}: ${errTxt}`);
        continue;
      }
      const memberDelays = [];
      for (const ft of tp.times) {
        const heardF = detectChirpAdaptive(chunks, sampleRate, ft - 60, ft + 560, noiseRms);
        if (heardF !== null) {
          memberDelays.push(heardF - ft);
        }
      }
      if (memberDelays.length < 2) {
        let peak = 0;
        for (const ft of tp.times) {
          peak = Math.max(peak, computePeakLevel(chunks, sampleRate, ft - 60, ft + 560));
        }
        const peakDb = levelToDb(peak);
        const noiseDb = levelToDb(noiseRms);
        const diag =
          peak < Math.max(0.0006, noiseRms * 1.6)
            ? t('band.diagSilent', { db: peakDb })
            : peak < 0.01
            ? t('band.diagWeak', { db: peakDb, noise: noiseDb })
            : t('band.diagUnclear', { db: peakDb });
        bandSync.reportPeerTweetSync(tp.id, {
          status: 'failed',
          mode: tweetMode,
          reason: t('band.tooQuietShort'),
        });
        summaryParts.push(`${tp.name}: ${diag}`);
        continue;
      }
      const { median: memberMedianDelay, spread: memberSpread } = computeRobustChirpDelay(memberDelays);
      const finalOffset = Math.max(-450, Math.min(450, Math.round(leaderMedianDelay - memberMedianDelay)));
      const spreadMs = Math.max(leaderSpread, memberSpread);

      bandSync.sendBtCalibrationResult(tp.id, {
        offsetMs: finalOffset,
        matchedCount: memberDelays.length,
        spreadMs,
        mode: tweetMode,
      });
      bandSync.reportPeerTweetSync(tp.id, {
        status: 'synced',
        offsetMs: finalOffset,
        mode: tweetMode,
      });
      const sign = finalOffset > 0 ? '+' : '';
      summaryParts.push(`${tp.name} ${sign}${finalOffset}ms (${memberDelays.length}/3)`);
      calibratedCount += 1;
    }

    if (calibratedCount === 0) {
      const summary = summaryParts.join(' · ');
      if (btAutoCalStatus) {
        const base = isSpeakerMode
          ? t('band.noSpkDetected', { summary })
          : plan.isBatch
          ? t('band.noBtBatchDetected', { summary })
          : t('band.noBtOneDetected', { name: targets[0].name });
        btAutoCalStatus.textContent = isSpeakerMode
          ? base
          : `${base}\n[${summary}]\n${t('band.failTipsAirpods')}`;
        btAutoCalStatus.style.whiteSpace = 'pre-line';
      }
      if (btFallbackTapBtn) btFallbackTapBtn.hidden = false;
      showToast(isSpeakerMode ? t('band.failSpkToast') : t('band.failBtToast'));
      return;
    }

    if (btFallbackTapBtn) btFallbackTapBtn.hidden = true;
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '1';
      const baseSummary = plan.isBatch
        ? t('band.batchResult', {
            done: calibratedCount,
            total: plan.targetPlans.length,
            summary: summaryParts.join(' · '),
          })
        : t('band.singleResult', { summary: summaryParts[0] });
      btAutoCalStatus.textContent = isSpeakerMode
        ? baseSummary
        : t('band.btResultHint', { base: baseSummary });
    }
    showToast(
      plan.isBatch
        ? t('band.calibratedBatchToast', {
            done: calibratedCount,
            total: plan.targetPlans.length,
          })
        : t('band.calibratedOneToast', { summary: summaryParts[0] }),
      3200
    );
    if (!autoSwitchedFromProfileId && !prevRawOffsetMs && tweetMode === 'bt') {
      postTweetReminderState = {
        role: 'leader',
        mode: tweetMode,
        profileName: bandSync.getSnapshot().activeOffsetProfile?.name || t('band.directZeroLabel'),
      };
    } else {
      postTweetReminderState = null;
    }
  } catch (err) {
    if (btAutoCalStatus) {
      btAutoCalStatus.textContent =
        err?.name === 'NotAllowedError'
          ? t('band.micDenied')
          : t('band.micError', { msg: err?.message || t('cal.micUnavailable') });
    }
    showToast(t('cal.micUnavailable'));
  } finally {
    if (progressTimer) clearInterval(progressTimer);
    btCalAbortFn = null;
    btCalActiveTargetCount = 0;
    if (recorder) recorder.stop();
    if (autoSwitchedFromProfileId) {
      bandSync.setOffsetProfile(autoSwitchedFromProfileId);
    } else if (prevRawOffsetMs !== null) {
      bandSync.setLatencyOffsetMs(prevRawOffsetMs);
    }
    if (isTemporarySinkOverride && engine.supportsOutputRouting()) {
      await engine.setOutputSinkId(prevSinkId);
    }
    isTemporarySinkOverride = false;
    await refreshAudioOutputDetection({ autoSwitch: true });
    isCalibrating = false;
    renderSyncUI(bandSync.getSnapshot());
  }
}

async function runAcousticCalibration() {
  if (isCalibrating) return;
  if (!bandSync.isConnected || bandSync.isLeader) {
    showToast(t('band.runOnFollowerToast'));
    return;
  }
  if (!bandSync.hasClockSync) {
    showToast(t('band.waitClockToast'));
    return;
  }
  if (engine.isPlaying || bandSync.isLeaderPlaying) {
    showToast(t('band.stopMetronomeTweetToast'));
    return;
  }

  ensureUnmutedForAudioAction();
  await refreshAudioOutputDetection({ autoSwitch: false });
  const snap = bandSync.getSnapshot();
  if (snap.activeOffsetProfile || (detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel))) {
    autoCalibrateStatus.dataset.calibrated = '0';
    autoCalibrateStatus.textContent = t('band.turnOffBtFollowerDesc');
    showToast(t('band.useOpenSpkToast'), 3000);
    return;
  }

  stopSyncCheckSequence();
  stopTapTestSequence();

  isCalibrating = true;
  autoCalibrateBtn.disabled = true;
  autoCalibrateStatus.dataset.calibrated = '0';
  autoCalibrateStatus.textContent = t('band.reqMicListening');
  engine.unlockAudio();

  let recorder = null;
  try {
    const cap = await beginMicCaptureWithAmbient();
    recorder = cap.recorder;
    const { ambientStart, ambientEnd } = cap;

    const baseLocalMs = performance.now() + 650;
    const leaderLocalTimes = [baseLocalMs, baseLocalMs + 1100, baseLocalMs + 2200];
    const followerLocalTimes = [baseLocalMs + 550, baseLocalMs + 1650, baseLocalMs + 2750];

    const masterTimes = leaderLocalTimes.map((t) => t + bandSync.getEffectiveClockOffsetMs(t));
    bandSync.sendCalibrationChirps(masterTimes);
    followerLocalTimes.forEach((t) => engine.scheduleCalibrationChirp(t));

    autoCalibrateStatus.textContent = t('band.listening6Tweets');

    const waitMs = Math.max(400, followerLocalTimes[2] + 500 - performance.now());
    await new Promise((r) => setTimeout(r, waitMs));

    const chunks = recorder.getChunks();
    const sampleRate = recorder.sampleRate;
    recorder.stop();
    recorder = null;

    const noiseRms = computeAmbientRms(chunks, sampleRate, ambientStart + 40, ambientEnd);
    const pairOffsets = [];

    for (let k = 0; k < 3; k++) {
      const heardL = detectChirpAdaptive(
        chunks,
        sampleRate,
        leaderLocalTimes[k] - 80,
        leaderLocalTimes[k] + 480,
        noiseRms
      );
      const heardF = detectChirpAdaptive(
        chunks,
        sampleRate,
        followerLocalTimes[k] - 80,
        followerLocalTimes[k] + 480,
        noiseRms
      );
      if (heardL !== null && heardF !== null) {
        const delayL = heardL - leaderLocalTimes[k];
        const delayF = heardF - followerLocalTimes[k];
        pairOffsets.push(delayL - delayF);
      }
    }

    if (pairOffsets.length < 2) {
      bandSync.setTweetSyncStatus({
        status: 'failed',
        offsetMs: bandSync.latencyOffsetMs,
        mode: 'speaker',
        reason: t('band.tooQuietShort'),
      });
      autoCalibrateStatus.textContent = t('band.notEnoughTweetsDesc');
      showToast(t('band.tweetsTooQuietToast'));
      return;
    }

    const { median: medianMs, spread: spreadMs } = computeMedianAndSpread(pairOffsets);
    if (spreadMs > 45) {
      bandSync.setTweetSyncStatus({
        status: 'failed',
        offsetMs: bandSync.latencyOffsetMs,
        mode: 'speaker',
        reason: `spread ${spreadMs}ms`,
      });
      autoCalibrateStatus.textContent = t('band.noisySpreadDesc', { spread: spreadMs });
      showToast(t('band.noisySpreadToast', { spread: spreadMs }), 3200);
      return;
    }

    const finalOffset = Math.max(-450, Math.min(450, Math.round(medianMs)));

    bandSync.setOffsetProfile('');
    bandSync.setLatencyOffsetMs(finalOffset);
    bandSync.setTweetSyncStatus({
      status: 'synced',
      offsetMs: finalOffset,
      mode: 'speaker',
    });
    const snapAfterSpk = bandSync.getSnapshot();
    postTweetReminderState = {
      role: 'follower',
      mode: 'speaker',
      offsetMs: finalOffset,
      profileName: snapAfterSpk.activeOffsetProfile?.name || t('band.directZeroLabel'),
    };
    autoCalibrateStatus.dataset.calibrated = '1';
    const sign = finalOffset > 0 ? '+' : '';
    autoCalibrateStatus.textContent = t('band.tweetSyncResultSummary', {
      sign,
      ms: finalOffset,
      matched: pairOffsets.length,
      spread: spreadMs,
    });
    showToast(t('band.tweetSyncDoneToast', { sign, ms: finalOffset }));
  } catch (err) {
    bandSync.setTweetSyncStatus({
      status: 'failed',
      offsetMs: bandSync.latencyOffsetMs,
      mode: 'speaker',
      reason: err?.name || 'mic-error',
    });
    autoCalibrateStatus.textContent =
      err?.name === 'NotAllowedError'
        ? t('band.micDeniedFollower')
        : t('band.micError', { msg: err?.message || t('cal.micUnavailable') });
    showToast(t('cal.micUnavailable'));
  } finally {
    if (recorder) recorder.stop();
    isCalibrating = false;
    renderSyncUI(bandSync.getSnapshot());
  }
}

async function requestLeaderOwnBtCalibration() {
  if (leaderBtCalPendingTargetId) {
    bandSync.sendLeaderBtCalCancel(leaderBtCalPendingTargetId);
    leaderBtCalPendingTargetId = '';
    pendingLeaderBtTarget = null;
    if (btAutoCalStatus) btAutoCalStatus.dataset.calibrated = '0';
    renderSyncUI(bandSync.getSnapshot());
    return;
  }
  if (isCalibrating) return;
  if (engine.isPlaying || bandSync.isLeaderPlaying) {
    showToast(t('cal.stopFirst'));
    return;
  }
  if (bandSync.isConnected && !bandSync.isLeader) {
    showToast(t('cal.connectFirst'));
    return;
  }

  // Always ask which profile to calibrate (or add new + detect BT) before opening temp QR / starting
  await refreshAudioOutputDetection({ autoSwitch: false });
  openTweetTargetModal();
}

async function confirmAndStartLeaderOwnBtCal() {
  if (isCalibrating) return;
  const snap = bandSync.getSnapshot();
  const targetProfile = resolveSelectedTweetTarget(snap);
  if (!targetProfile) {
    showToast(t('band.enterTargetNameToast'), 2600);
    tweetTargetCustomInput?.focus();
    return;
  }

  engine.unlockAudio();
  const running = await engine.ensureRunning(250);
  if (!running) {
    showToast(t('play.audioBlocked'));
    return;
  }

  closeTweetTargetModal();
  pendingLeaderBtTarget = targetProfile;

  // Case 1: Not connected yet -> now open temp room & pop up QR code
  if (!bandSync.isConnected) {
    await ensureTweetHelpTempRoomOpen();
    if (bandSync.isConnected && bandSync.roomCode) {
      showToast(t('band.tempRoomOpenedToast', { code: bandSync.roomCode }), 3200);
    }
    return;
  }

  // Case 2: Leader connected with 0 peers -> pop up QR code right in Step 2
  if (bandSync.peers.size === 0) {
    isTweetHelpTempRoom = true;
    lastTweetHelpQrCode = '';
    renderSyncUI(bandSync.getSnapshot());
    return;
  }

  const allPeers = Array.from(bandSync.peers.values());
  const selectedVal = btCalPeerSelect?.value || '';
  const targetPeer = allPeers.find((p) => p.id === selectedVal) || allPeers[0];
  if (!targetPeer) return;

  leaderBtCalPendingTargetId = targetPeer.id;
  if (btAutoCalStatus) {
    btAutoCalStatus.dataset.calibrated = '0';
    btAutoCalStatus.textContent = t('band.leaderBtWaitingDesc', { name: targetPeer.name });
  }
  bandSync.sendLeaderBtCalReq(targetPeer.id, targetProfile.name || '');
  showToast(t('band.leaderBtWaitingToast', { name: targetPeer.name }), 3200);
  renderSyncUI(bandSync.getSnapshot());
}

async function runFollowerAssistLeaderBtCal() {
  if (isCalibrating || !leaderBtCalAssistRequest) return;
  if (!bandSync.isConnected || bandSync.isLeader) return;
  if (!bandSync.hasClockSync) {
    showToast(t('band.waitClockToast'));
    return;
  }
  if (engine.isPlaying || bandSync.isLeaderPlaying) {
    showToast(t('band.stopMetronomeTweetToast'));
    return;
  }

  const targetLeaderId = leaderBtCalAssistRequest.fromPeerId || bandSync.leaderId;
  const leaderName = leaderBtCalAssistRequest.fromName || 'Band Leader';
  if (!targetLeaderId) return;

  await refreshAudioOutputDetection({ autoSwitch: false });
  const snap = bandSync.getSnapshot();
  if (
    snap.activeOffsetProfile ||
    Math.abs(snap.latencyOffsetMs) > 40 ||
    (detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel))
  ) {
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '0';
      btAutoCalStatus.textContent = t('band.leaderBtAssistUseSpeaker');
    }
    showToast(t('band.useOpenSpkToast'), 3000);
    return;
  }

  stopSyncCheckSequence();
  stopTapTestSequence();

  isCalibrating = true;
  if (leaderBtCalAssistStartBtn) leaderBtCalAssistStartBtn.disabled = true;
  if (leaderBtCalAssistDeclineBtn) leaderBtCalAssistDeclineBtn.disabled = true;
  if (helperStartListenBtn) helperStartListenBtn.disabled = true;
  if (helperDeclineBtn) helperDeclineBtn.disabled = true;
  const setAssistStatusText = (txt, calibrated = '0') => {
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = calibrated;
      btAutoCalStatus.textContent = txt;
    }
    if (helperStatusNote) {
      helperStatusNote.textContent = txt;
    }
  };
  setAssistStatusText(t('band.reqMicListening'), '0');
  engine.unlockAudio();

  let recorder = null;
  try {
    const cap = await beginMicCaptureWithAmbient();
    recorder = cap.recorder;
    const { ambientStart, ambientEnd } = cap;

    const baseLocalMs = performance.now() + 950;
    const followerLocalTimes = [baseLocalMs, baseLocalMs + 1100, baseLocalMs + 2200];
    const leaderLocalTimes = [baseLocalMs + 550, baseLocalMs + 1650, baseLocalMs + 2750];

    const masterTimes = leaderLocalTimes.map((ts) => ts + bandSync.getEffectiveClockOffsetMs(ts));
    bandSync.sendLeaderBtCalChirps(targetLeaderId, masterTimes);
    followerLocalTimes.forEach((ts) => engine.scheduleCalibrationChirp(ts));

    setAssistStatusText(t('band.leaderBtAssistListening', { name: leaderName }));

    const waitMs = Math.max(450, leaderLocalTimes[2] + 620 - performance.now());
    await new Promise((r) => setTimeout(r, waitMs));

    const chunks = recorder.getChunks();
    const sampleRate = recorder.sampleRate;
    recorder.stop();
    recorder = null;

    const noiseRms = computeAmbientRms(chunks, sampleRate, ambientStart + 40, ambientEnd);
    const followerDelays = [];
    for (const ft of followerLocalTimes) {
      const heardF = detectChirpAdaptive(chunks, sampleRate, ft - 80, ft + 420, noiseRms);
      if (heardF !== null) {
        followerDelays.push(heardF - ft);
      }
    }
    if (followerDelays.length < 2) {
      bandSync.sendLeaderBtCalError(targetLeaderId, t('band.tooQuietShort'));
      setAssistStatusText(t('band.leaderBtAssistNoSpkTweets'));
      showToast(t('band.tweetsTooQuietToast'));
      return;
    }

    const leaderDelays = [];
    for (const lt of leaderLocalTimes) {
      const heardL = detectChirpAdaptive(chunks, sampleRate, lt - 60, lt + 560, noiseRms);
      if (heardL !== null) {
        leaderDelays.push(heardL - lt);
      }
    }
    if (leaderDelays.length < 2) {
      bandSync.sendLeaderBtCalError(targetLeaderId, t('band.tooQuietShort'));
      setAssistStatusText(t('band.leaderBtAssistNoLeaderTweets'));
      showToast(t('band.failBtToast'));
      return;
    }

    const { median: followerMedianDelay, spread: followerSpread } = computeRobustChirpDelay(followerDelays);
    const { median: leaderMedianDelay, spread: leaderSpread } = computeRobustChirpDelay(leaderDelays);
    const spreadMs = Math.max(followerSpread, leaderSpread);
    if (spreadMs > 45) {
      bandSync.sendLeaderBtCalError(targetLeaderId, `spread ${spreadMs}ms`);
      setAssistStatusText(t('band.noisySpreadDesc', { spread: spreadMs }));
      showToast(t('band.noisySpreadToast', { spread: spreadMs }), 3200);
      return;
    }

    const followerSpeakerOffsetMs =
      !snap.activeOffsetProfile ? snap.latencyOffsetMs : 0;
    const finalOffset = Math.max(
      -450,
      Math.min(450, Math.round(followerMedianDelay - leaderMedianDelay + followerSpeakerOffsetMs))
    );

    bandSync.sendLeaderBtCalResult(targetLeaderId, {
      offsetMs: finalOffset,
      matchedCount: leaderDelays.length,
      spreadMs,
    });
    leaderBtCalAssistRequest = null;

    const sign = finalOffset > 0 ? '+' : '';
    const doneText = t('band.leaderBtAssistDone', {
      name: leaderName,
      sign,
      ms: finalOffset,
      matched: leaderDelays.length,
      spread: spreadMs,
    });
    helperDoneMessage = doneText;
    setAssistStatusText(doneText, '1');
    showToast(doneText, 3200);
  } catch (err) {
    const errReason = err?.name === 'NotAllowedError' ? 'mic-denied' : err?.message || 'mic-error';
    bandSync.sendLeaderBtCalError(targetLeaderId, errReason);
    setAssistStatusText(
      err?.name === 'NotAllowedError'
        ? t('band.micDeniedFollower')
        : t('band.micError', { msg: err?.message || t('cal.micUnavailable') })
    );
    showToast(t('cal.micUnavailable'));
  } finally {
    if (recorder) recorder.stop();
    isCalibrating = false;
    renderSyncUI(bandSync.getSnapshot());
  }
}

if (btAutoCalBtn) {
  btAutoCalBtn.addEventListener('click', () => {
    if (!bandSync.isConnected || (bandSync.isLeader && bandSync.peers.size === 0) || leaderTweetMode === 'leader-bt') {
      requestLeaderOwnBtCalibration();
    } else {
      runLeaderBtCalibration();
    }
  });
}
if (tweetHelpCopyLinkBtn) {
  tweetHelpCopyLinkBtn.addEventListener('click', () => {
    if (!bandSync.roomCode) return;
    const url = getTweetHelpInviteUrl(bandSync.roomCode);
    shareOrCopy(
      t('helper.shareTitle', { code: bandSync.roomCode }),
      t('helper.shareText', { code: bandSync.roomCode }),
      url
    );
  });
}
if (helperNameInput) {
  helperNameInput.addEventListener('change', () => {
    bandSync.setDisplayName(helperNameInput.value);
    if (syncNameInput) syncNameInput.value = bandSync.displayName;
  });
}
if (helperJoinBtn) {
  helperJoinBtn.addEventListener('click', async () => {
    if (helperNameInput && helperNameInput.value.trim()) {
      bandSync.setDisplayName(helperNameInput.value);
    }
    const code = pendingHelperRoomCode || joinRoomInput?.value || '';
    if (code.length >= 3) {
      helperDoneMessage = '';
      await performJoinRoom(code, 'joined');
    }
  });
}
if (helperResetZeroBtn) {
  helperResetZeroBtn.addEventListener('click', () => {
    bandSync.setOffsetProfile('');
    if (bandSync.latencyOffsetMs !== 0) bandSync.setLatencyOffsetMs(0);
    renderSyncUI(bandSync.getSnapshot());
  });
}
if (helperStartListenBtn) {
  helperStartListenBtn.addEventListener('click', () => {
    runFollowerAssistLeaderBtCal();
  });
}
if (helperDeclineBtn) {
  helperDeclineBtn.addEventListener('click', () => {
    if (leaderBtCalAssistRequest?.fromPeerId) {
      bandSync.sendLeaderBtCalError(leaderBtCalAssistRequest.fromPeerId, 'declined');
    }
    leaderBtCalAssistRequest = null;
    renderSyncUI(bandSync.getSnapshot());
  });
}
const exitHelperRoom = () => {
  if (bandSync.isConnected) bandSync.leaveRoom();
  setTempMuted(false);
  helperDoneMessage = '';
  leaderBtCalAssistRequest = null;
  renderSyncUI(bandSync.getSnapshot());
};
if (helperLeaveBtn) helperLeaveBtn.addEventListener('click', exitHelperRoom);
if (helperDoneLeaveBtn) helperDoneLeaveBtn.addEventListener('click', () => {
  exitHelperRoom();
  closeAllSheets();
});
if (helperExitModeBtn) {
  helperExitModeBtn.addEventListener('click', () => {
    isTweetHelpHelperMode = false;
    helperDoneMessage = '';
    renderSyncUI(bandSync.getSnapshot());
  });
}
if (tweetHelpCloseRoomBtn) {
  tweetHelpCloseRoomBtn.addEventListener('click', () => {
    if (leaderBtCalPendingTargetId) {
      bandSync.sendLeaderBtCalCancel(leaderBtCalPendingTargetId);
    }
    leaderBtCalPendingTargetId = '';
    pendingLeaderBtTarget = null;
    isTweetHelpTempRoom = false;
    lastTweetHelpQrCode = '';
    postTweetReminderState = null;
    if (bandSync.isConnected) {
      bandSync.leaveRoom();
    }
    renderSyncUI(bandSync.getSnapshot());
    showToast(t('band.closedTempRoomToast'), 2400);
  });
}
btCalModeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const raw = btn.dataset.tweetMode;
    const next = raw === 'bt' ? 'bt' : 'leader-bt';
    if (next === leaderTweetMode) return;
    if (leaderBtCalPendingTargetId) {
      bandSync.sendLeaderBtCalCancel(leaderBtCalPendingTargetId);
      leaderBtCalPendingTargetId = '';
      pendingLeaderBtTarget = null;
    }
    leaderTweetMode = next;
    if (btAutoCalStatus) btAutoCalStatus.dataset.calibrated = '0';
    renderSyncUI(bandSync.getSnapshot());
  });
});
if (closeTweetTargetModalBtn) {
  closeTweetTargetModalBtn.addEventListener('click', () => closeTweetTargetModal());
}
if (tweetTargetCancelBtn) {
  tweetTargetCancelBtn.addEventListener('click', () => closeTweetTargetModal());
}
if (tweetTargetModalBackdrop) {
  tweetTargetModalBackdrop.addEventListener('click', (e) => {
    if (e.target === tweetTargetModalBackdrop) closeTweetTargetModal();
  });
}
if (tweetTargetStartBtn) {
  tweetTargetStartBtn.addEventListener('click', () => {
    confirmAndStartLeaderOwnBtCal();
  });
}
if (tweetTargetCustomInput) {
  tweetTargetCustomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmAndStartLeaderOwnBtCal();
    }
  });
}
if (tweetDetectBtBtn) {
  tweetDetectBtBtn.addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast(t('band.detectBtUnsupported'), 2600);
      return;
    }
    tweetDetectBtBtn.disabled = true;
    try {
      // Briefly open & close an audio stream solely so the browser unlocks output device labels
      const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      tempStream.getTracks().forEach((tr) => tr.stop());
      await refreshAudioOutputDetection({ autoSwitch: false });
      const btDetected = Boolean(detectedOutputLabel && isLikelyBluetoothLabel(detectedOutputLabel));
      const snapNow = bandSync.getSnapshot();
      if (btDetected) {
        const matched = bandSync.matchProfileForDevice(detectedOutputLabel, detectedOutputSinkId);
        selectedTweetTargetValue = matched ? matched.id : '__detected__';
        renderTweetTargetPicker(snapNow);
        showToast(t('band.detectBtFoundToast', { label: detectedOutputLabel }), 2800);
      } else {
        renderTweetTargetPicker(snapNow);
        showToast(t('band.detectBtNoneToast'), 2800);
      }
    } catch (err) {
      showToast(
        err?.name === 'NotAllowedError' ? t('band.micDenied') : t('cal.micUnavailable'),
        2800
      );
    } finally {
      tweetDetectBtBtn.disabled = isCalibrating;
    }
  });
}
if (leaderBtCalAssistStartBtn) {
  leaderBtCalAssistStartBtn.addEventListener('click', () => {
    runFollowerAssistLeaderBtCal();
  });
}
if (leaderBtCalAssistDeclineBtn) {
  leaderBtCalAssistDeclineBtn.addEventListener('click', () => {
    if (leaderBtCalAssistRequest?.fromPeerId) {
      bandSync.sendLeaderBtCalError(leaderBtCalAssistRequest.fromPeerId, 'declined');
    }
    leaderBtCalAssistRequest = null;
    renderSyncUI(bandSync.getSnapshot());
  });
}
if (btCalPeerSelect) {
  btCalPeerSelect.addEventListener('change', () => {
    if (btAutoCalStatus) btAutoCalStatus.dataset.calibrated = '0';
    renderSyncUI(bandSync.getSnapshot());
  });
}
let micTestRecorder = null;
let micTestTimer = null;
function stopMicLevelTest() {
  if (micTestTimer) clearInterval(micTestTimer);
  micTestTimer = null;
  if (micTestRecorder) {
    try {
      micTestRecorder.stop();
    } catch {
      // ignore
    }
    micTestRecorder = null;
  }
  if (btMicTestBtn) btMicTestBtn.textContent = t('band.micTestBtn');
}
if (btMicTestBtn) {
  btMicTestBtn.addEventListener('click', async () => {
    if (micTestRecorder) {
      stopMicLevelTest();
      return;
    }
    if (isCalibrating || tapCalState.active || engine.isPlaying) {
      showToast(t('band.stopPlayBtToast'));
      return;
    }
    try {
      micTestRecorder = await engine.startMicCapture();
    } catch (err) {
      showToast(
        err?.name === 'NotAllowedError' ? t('band.micDenied') : t('band.micError', { msg: err?.message || '' }),
        3000
      );
      return;
    }
    btMicTestBtn.textContent = t('band.micTestStop');
    if (btMicMeterWrap) btMicMeterWrap.hidden = false;
    if (btMicMeterText) btMicMeterText.textContent = t('band.micTestHintIdle');
    const startedAt = performance.now();
    let basePeak = 0;
    let maxPeak = 0;
    micTestTimer = setInterval(() => {
      if (!micTestRecorder) return;
      const now = performance.now();
      const chunks = micTestRecorder.getChunks();
      const peak = computePeakLevel(chunks, micTestRecorder.sampleRate, now - 160, now);
      if (now - startedAt < 700) basePeak = Math.max(basePeak, peak);
      else maxPeak = Math.max(maxPeak * 0.97, peak);
      const db = levelToDb(peak);
      if (btMicMeterFill) {
        btMicMeterFill.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 50) * 100))}%`;
      }
      if (now - startedAt > 1000 && btMicMeterText) {
        const ref = Math.max(0.0008, basePeak * 2.5);
        btMicMeterText.textContent =
          maxPeak < ref
            ? t('band.micTestSilent')
            : maxPeak < 0.02
            ? t('band.micTestWeak')
            : t('band.micTestGood');
      }
      if (now - startedAt > 20000) stopMicLevelTest();
      // Chunk buffer grows; trim old audio to keep memory flat
      if (chunks.length > 400) chunks.splice(0, chunks.length - 200);
    }, 120);
  });
}
if (btFallbackTapBtn) {
  btFallbackTapBtn.addEventListener('click', () => {
    btFallbackTapBtn.hidden = true;
    tapCalBtn?.closest('details')?.setAttribute('open', '');
    tapCalBtn?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    startTapCalibration();
  });
}
if (btArmTestBtn) {
  btArmTestBtn.addEventListener('click', async () => {
    if (engine.isPlaying) {
      showToast(t('band.stopPlayBtToast'));
      return;
    }
    ensureUnmutedForAudioAction();
    engine.unlockAudio();
    const ok = await engine.ensureRunning(220);
    if (!ok) {
      showToast(t('play.audioBlocked'));
      return;
    }
    const now = performance.now();
    engine.scheduleCalibrationWakeup(now + 20, 0.9);
    engine.scheduleCalibrationChirp(now + 260);
    if (btAutoCalStatus) {
      btAutoCalStatus.dataset.calibrated = '0';
      btAutoCalStatus.textContent = t('band.btArmedDesc');
    }
    showToast(t('band.btArmedToast'), 2400);
  });
}
autoCalibrateBtn.addEventListener('click', runAcousticCalibration);

// Auto-arm mobile Web Audio on any tap while in a Band Sync room
document.addEventListener(
  'pointerdown',
  () => {
    if (bandSync.isConnected && !engine.isAudioRunning()) {
      engine.unlockAudio();
    }
  },
  { passive: true }
);

// Android Back button: close topmost modal/sheet or exit Stage Mode before leaving page
window.addEventListener('popstate', (e) => {
  if (ignoringHistoryPopCount > 0) {
    ignoringHistoryPopCount -= 1;
    return;
  }
  const rawDepth = e.state?.syncUiDepth;
  const targetDepth =
    typeof rawDepth === 'number' ? Math.max(0, Math.min(uiHistoryStack.length, rawDepth)) : 0;
  committedHistoryDepth = targetDepth;
  while (uiHistoryStack.length > targetDepth) {
    const top = uiHistoryStack.pop();
    if (top === 'sound') {
      closeSoundModal({ fromHistory: true });
    } else if (top === 'qrScanner') {
      closeQrScanner({ fromHistory: true });
    } else if (top === 'import') {
      closeImportModal({ fromHistory: true });
    } else if (top === 'unsaved') {
      closeUnsavedModal({ fromHistory: true, runCancel: true });
    } else if (top === 'leaderAction') {
      closeLeaderActionModal('cancel', { fromHistory: true });
    } else if (top === 'rampPicker') {
      closeRampPickerModal({ fromHistory: true });
    } else if (top === 'tweetTarget') {
      closeTweetTargetModal({ fromHistory: true });
    } else if (top === 'tweetGuide') {
      closeTweetSyncGuide({ fromHistory: true });
    } else if (top === 'sheet') {
      closeAllSheets({ fromHistory: true });
    } else if (top === 'stage') {
      exitStageMode({ fromHistory: true });
    }
  }
});

// Stop audio & room connection when navigating away / closing page (keep playing on app switch / lock screen)
function handlePageLeave() {
  closeQrScanner({ fromHistory: true });
  cancelCountIn();
  engine.shutdown();
  releaseWakeLock();
  if (bandSync.isConnected) {
    bandSync.leaveRoom(true);
  }
}

window.addEventListener('pagehide', handlePageLeave);
window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedSongChanges()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
document.addEventListener('freeze', handlePageLeave);

window.addEventListener('pageshow', (e) => {
  if (e.persisted) {
    if (launchSplash) {
      launchSplash.classList.remove('is-leaving');
      launchSplash.hidden = true;
    }
    renderTempMute();
    renderPlayState();
    renderSyncUI(bandSync.getSnapshot());
    if (isStageMode) renderStageModeMeta();
  }
});

// Visibility Wake Lock recovery & Android screen-off lookahead boost
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    engine.setBackgroundLookahead(true);
    return;
  }
  engine.setBackgroundLookahead(false);
  if (document.visibilityState === 'visible') {
    if (engine.isPlaying) requestWakeLock();
    if (bandSync.isConnected && !bandSync.isLeader && bandSync.isLeaderPlaying) {
      const anchor = bandSync.transportToLocalAnchor(bandSync.activeTransport);
      if (anchor && engine.isPlaying) {
        engine.syncPhase(acousticPerfToAudioTime(anchor.localPerfMs), anchor.anchorBeat);
      }
    }
  }
});

// Keyboard Shortcuts
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (tapCalState.active) {
      if (!e.repeat) {
        const tapPerfMs = performance.now();
        if (tapCalPad) {
          tapCalPad.classList.add('is-pressed');
          setTimeout(() => tapCalPad.classList.remove('is-pressed'), 90);
        }
        recordTapCalTap(tapPerfMs);
      }
      return;
    }
    togglePlay();
  } else if (e.key === 'Escape') {
    closeQrScanner();
    closeSoundModal();
    closeImportModal();
    closeUnsavedModal({ runCancel: true });
    closeLeaderActionModal('cancel');
    closeRampPickerModal();
    closeTweetTargetModal();
    closeTweetSyncGuide();
    closeAllSheets();
    if (isStageMode) exitStageMode();
  } else if (!isStageMode) {
    if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
      e.preventDefault();
      if (!guardFollowerControl()) setBpm(state.bpm + (e.shiftKey ? 5 : 1));
    } else if (e.key === 'ArrowDown' || e.key === '-') {
      e.preventDefault();
      if (!guardFollowerControl()) setBpm(state.bpm - (e.shiftKey ? 5 : 1));
    } else if (e.key === 't' || e.key === 'T') {
      handleTapTempo();
    }
  }
  if (e.key === 'ArrowLeft' && activeSongIndex >= 0) {
    prevSongBtn.click();
  } else if (e.key === 'ArrowRight' && activeSongIndex >= 0) {
    nextSongBtn.click();
  }
});

// ============================================================================
// Incoming URL Hash Handler (#setlist=... or #room=...)
// ============================================================================
function handleIncomingHash() {
  const hash = window.location.hash || '';
  if (hash.startsWith('#setlist=')) {
    const encoded = hash.slice('#setlist='.length);
    const decoded = decodeSetlistFromUrl(encoded);
    history.replaceState(
      { ...(history.state || {}), syncUiDepth: 0 },
      '',
      window.location.pathname + window.location.search
    );
    if (decoded) {
      openImportModal(
        decoded,
        t('import.urlTitle'),
        `"${decoded.name}" (${t('import.songCount', { n: decoded.songs.length, s: decoded.songs.length === 1 ? '' : 's' })})`
      );
    } else {
      showToast(t('toast.invalidShareLink'));
    }
    return true;
  } else if (hash.startsWith('#help=')) {
    const code = normalizeRoomCode(hash.slice('#help='.length));
    history.replaceState(
      { ...(history.state || {}), syncUiDepth: 0 },
      '',
      window.location.pathname + window.location.search
    );
    if (code.length >= 3) {
      isTweetHelpHelperMode = true;
      pendingHelperRoomCode = code;
      helperDoneMessage = '';
      if (joinRoomInput) joinRoomInput.value = code;
      openSyncSheet('room');
    }
    return true;
  } else if (hash.startsWith('#room=')) {
    const code = normalizeRoomCode(hash.slice('#room='.length));
    history.replaceState(
      { ...(history.state || {}), syncUiDepth: 0 },
      '',
      window.location.pathname + window.location.search
    );
    if (code.length >= 3) {
      isTweetHelpHelperMode = false;
      joinRoomInput.value = code;
      openSyncSheet('room');
      showToast(t('toast.tapJoinArmHash', { code }), 3200);
    }
    return true;
  }
  return false;
}

window.addEventListener('hashchange', handleIncomingHash);

// ============================================================================
// Initial Render & Boot
// ============================================================================
if (appVersionBadge) appVersionBadge.textContent = APP_VERSION;
if (creditVersionText) creditVersionText.textContent = APP_VERSION;
if (launchSplashSub) launchSplashSub.textContent = t('splash.sub', { ver: APP_VERSION });
applyLanguage(state.language);
syncEngineWithState();
applyTheme(state.theme);
renderBpm();
renderBeatsCount();
renderVolumeAndPower();
renderStepMeterVisibility();
renderStageRamp();
renderStageLock();
initMediaSessionHandlers();
renderPlayState();
try {
  if (typeof history.state?.syncUiDepth !== 'number') {
    history.replaceState({ ...(history.state || {}), syncUiDepth: 0 }, '');
  }
} catch {
  // ignore
}
const hasIncomingHash = handleIncomingHash();
if (!hasIncomingHash) {
  const defaultSetlist = getActiveSetlist();
  if (defaultSetlist && defaultSetlist.songs.length > 0) {
    loadSongAtIndex(0, { broadcast: false });
  }
}
refreshAudioOutputDetection({ autoSwitch: true });
applySinkForActiveProfile();

if (launchSplash) {
  if (hasIncomingHash) {
    launchSplash.hidden = true;
  } else {
    let dismissed = false;
    let splashTimer = null;
    const dismissLaunchSplash = () => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(splashTimer);
      launchSplash.classList.add('is-leaving');
      setTimeout(() => {
        launchSplash.hidden = true;
      }, 280);
    };
    splashTimer = setTimeout(dismissLaunchSplash, 720);
    launchSplash.addEventListener('pointerdown', dismissLaunchSplash, { once: true });
    launchSplash.addEventListener('click', dismissLaunchSplash, { once: true });
  }
}

// Register Service Worker for offline PWA support (bypass stale HTTP cache on sw.js)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}
