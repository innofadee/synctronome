import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readText(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

// Provide minimal browser globals for headless ESM imports
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => {
    memStore.set(k, String(v));
  },
  removeItem: (k) => {
    memStore.delete(k);
  },
};

const { setActiveLanguagePref, t } = await import('../js/i18n.js');
const { BT_QUICK_NAME_PRESETS, cleanAudioOutputLabel, isLikelyBluetoothLabel } = await import(
  '../js/audio-device-detect.js'
);
const { BandSyncClient, loadOffsetProfiles } = await import('../js/band-sync.js');
const { MetronomeEngine } = await import('../js/audio-engine.js');

const html = readText('index.html');
const appJs = readText('js/app.js');
const swJs = readText('sw.js');
const i18nSrc = readText('js/i18n.js');

// 1. Every DOM ID referenced in js/app.js exists in index.html
const domIds = [...new Set([...appJs.matchAll(/getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g)].map((m) => m[1]))];
const missingDomIds = domIds.filter((id) => !html.includes(`id="${id}"`));
assert.deepEqual(missingDomIds, [], `Missing DOM IDs in index.html: ${missingDomIds.join(', ')}`);

// 2. Every i18n key used in HTML/app.js is defined in both en and zh-HK, plus terminology consistency
const htmlI18nKeys = [
  ...html.matchAll(/data-i18n(?:-title|-placeholder|-aria)?=['"]([A-Za-z0-9_.-]+)['"]/g),
].map((m) => m[1]);
const appI18nKeys = [...appJs.matchAll(/\bt\(\s*['"]([A-Za-z0-9_.-]+)['"]/g)].map((m) => m[1]);
const allI18nKeys = [...new Set([...htmlI18nKeys, ...appI18nKeys])];

for (const lang of ['en', 'zh-HK']) {
  setActiveLanguagePref(lang);
  const missing = allI18nKeys.filter((k) => t(k) === k);
  assert.deepEqual(missing, [], `Missing ${lang} i18n keys: ${missing.join(', ')}`);
  for (const k of allI18nKeys) {
    const val = t(k);
    assert.equal(/TweetHelp/i.test(val), false, `Legacy TweetHelp text in ${lang} "${k}": ${val}`);
    if (lang === 'zh-HK') {
      assert.equal(/校正/.test(val), false, `zh-HK key "${k}" uses 校正 instead of 校準: ${val}`);
      assert.equal(/閃屏/.test(val), false, `zh-HK key "${k}" uses 閃屏 instead of 螢幕: ${val}`);
    }
  }
}

// 3. Every asset listed in sw.js exists on disk
const assetMatches = [...swJs.matchAll(/['"]\.\/([^'"]*)['"]/g)].map((m) => m[1]);
assert.ok(assetMatches.length > 0, 'sw.js ASSETS list should not be empty');
const missingAssets = assetMatches
  .filter((rel) => rel.length > 0)
  .filter((rel) => !fs.existsSync(path.join(rootDir, rel)));
assert.deepEqual(missingAssets, [], `Missing precache assets in sw.js: ${missingAssets.join(', ')}`);

// 4. Audio output label heuristics & presets
assert.ok(BT_QUICK_NAME_PRESETS.length >= 3, 'Expected quick BT preset names');
assert.equal(cleanAudioOutputLabel('Default - AirPods Pro'), 'AirPods Pro');
assert.equal(cleanAudioOutputLabel('預設 - Sony WF-1000XM5'), 'Sony WF-1000XM5');
assert.equal(isLikelyBluetoothLabel('AirPods Pro'), true);
assert.equal(isLikelyBluetoothLabel('MacBook Pro Speakers'), false);

// 5. MetronomeEngine temp mute, 200% boost clamp, and session easter egg cue synthesis
const eng = new MetronomeEngine();
eng.setVolume(2.0);
assert.equal(eng.volume, 2);
eng.setVolume(3.5);
assert.equal(eng.volume, 2);
eng.setMuted(true);
assert.equal(eng.muted, true);
assert.equal(eng.easterEggEnabled, false);
eng.setEasterEggEnabled(true);
assert.equal(eng.easterEggEnabled, true);
const scheduledNodes = [];
const mockGain = { connect() {} };
const mockOsc = () => ({
  type: 'sine',
  frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
  connect() {},
  start() {
    scheduledNodes.push('osc');
  },
  stop() {},
});
eng.masterGain = mockGain;
eng.audioCtx = {
  currentTime: 10,
  createOscillator: mockOsc,
  createBiquadFilter: () => ({ type: 'bandpass', Q: { value: 1 }, frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
  createGain: () => ({ gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }),
};
for (const k of ['music', 'verse', 'chorus', 'bridge', 'ending']) {
  // Count-in mode does not invoke easterEgg unless explicitly requested
  assert.equal(eng.scheduleVoiceCueClip(k, 10.5), false, `Count-in cue ${k} must remain vocal, not easter egg`);
  assert.equal(eng.scheduleVoiceCueClip(k, 10.5, 1.2, { easterEgg: true }), true, `Instant easter egg cue ${k} should schedule cleanly`);
}
// Follower receives Leader's easterEgg: true even when follower hasn't unlocked easter eggs locally
eng.setEasterEggEnabled(false);
assert.equal(eng.scheduleVoiceCueClip('chorus', 10.8, 1.2, { easterEgg: true }), true);
assert.equal(eng.playEasterEggFeedback('nudge5'), true);
assert.equal(eng.playEasterEggFeedback('unlock'), true);
assert.ok(scheduledNodes.length >= 20, 'Easter egg cues and feedback chime should synthesize Web Audio nodes');
eng.setBackgroundLookahead(true);
assert.equal(eng.scheduleAheadTime, 1.8);
eng.setBackgroundLookahead(false);
assert.equal(eng.scheduleAheadTime, 0.14);

// 5b. Full MetronomeEngine start() / _scheduler() click scheduling runtime check
const clickStarts = [];
globalThis.window = {
  AudioContext: class {
    constructor() {
      this.currentTime = 1.0;
      this.sampleRate = 48000;
      this.state = 'running';
      this.destination = { id: 'dest' };
    }
    addEventListener() {}
    resume() { return Promise.resolve(); }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
        connect() {},
      };
    }
    createDynamicsCompressor() {
      return { threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 }, connect() {} };
    }
    createWaveShaper() {
      return { curve: null, oversample: '', connect() {} };
    }
    createBuffer(ch, len) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createOscillator() {
      return {
        type: '',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start(t) { clickStarts.push(t); },
        stop() {},
      };
    }
    createBiquadFilter() {
      return { type: '', Q: { value: 0 }, frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createBufferSource() {
      return { buffer: null, connect() {}, start(t) { clickStarts.push(t); }, stop() {} };
    }
  },
  setInterval: () => 1,
  clearInterval: () => {},
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
};
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
globalThis.document = {
  createElement: () => ({ setAttribute() {}, play: () => Promise.resolve(), pause() {}, currentTime: 0 }),
};
const playEng = new MetronomeEngine();
playEng.start();
assert.equal(playEng.isPlaying, true);
assert.ok(clickStarts.length >= 1, 'MetronomeEngine.start() must schedule initial click audio nodes');
playEng.stop();
assert.equal(playEng.isPlaying, false);

// 6. BandSyncClient profiles, 0ms calibration sync, and helper result routing
memStore.clear();
const initialStore = loadOffsetProfiles();
assert.deepEqual(initialStore, { activeId: '', profiles: [] });

const helper = new BandSyncClient({ isLeader: false });
helper.status = 'connected';
helper.mqtt = { connected: true };
const sentMsgs = [];
helper._publishDirect = (targetPeerId, msg) => {
  sentMsgs.push({ targetPeerId, msg });
};
const helperSent = helper.sendLeaderBtCalResult('peer-leader', {
  offsetMs: -185,
  matchedCount: 3,
  spreadMs: 4,
});
assert.equal(helperSent, true);
assert.equal(sentMsgs.length, 1);
assert.equal(sentMsgs[0].msg.t, 'leader-bt-cal-result');
assert.equal(sentMsgs[0].msg.offsetMs, -185);

const leader = new BandSyncClient({ isLeader: true });
leader.status = 'connected';
leader.mqtt = { connected: true };
const presenceMsgs = [];
leader._publishPresence = () => {
  presenceMsgs.push({ ...leader.selfTweetSync });
};
const { profile, created } = leader.upsertAutoBtProfile({ offsetMs: -185, name: 'AirPods Pro' });
assert.equal(created, true);
assert.equal(profile.calibrated, true);
assert.equal(leader.latencyOffsetMs, -185);

const broadcasts = [];
leader.leaderId = leader.selfId;
leader._publishBroadcast = (msg) => {
  broadcasts.push(msg);
};
leader.broadcastLiveCue({ kind: 'clip', clipKey: 'verse', easterEgg: true });
assert.equal(broadcasts.at(-1)?.cue?.easterEgg, true);
const receivedCues = [];
helper.leaderId = leader.selfId;
helper.onRemoteLiveCue = (cue) => {
  receivedCues.push(cue);
};
helper._handleSyncMessage(broadcasts.at(-1), leader.selfId);
assert.equal(receivedCues.at(-1)?.clipKey, 'verse');
assert.equal(receivedCues.at(-1)?.easterEgg, true);

// Leader kicking a peer removes them & fires onKicked on target client
leader.peers.set(helper.selfId, { id: helper.selfId, name: 'Drummer', lastSeenWall: Date.now(), tweetSync: null });
let kickedBy = '';
helper.onKicked = ({ byName }) => {
  kickedBy = byName;
};
assert.equal(leader.kickPeer(helper.selfId), true);
assert.equal(leader.peers.has(helper.selfId), false);
assert.equal(broadcasts.at(-1)?.t, 'kick');
helper.mqtt.close = () => {};
helper._handleSyncMessage(broadcasts.at(-1), leader.selfId);
assert.ok(kickedBy.length > 0, 'Kicked peer should receive onKicked callback');
assert.equal(helper.status, 'disconnected');

// Resetting active profile back to 0 ms should mark it uncalibrated & publish presence
leader.setLatencyOffsetMs(0);
assert.equal(leader._getActiveProfile()?.calibrated, false);
assert.equal(leader.selfTweetSync.status, 'uncalibrated');
assert.ok(presenceMsgs.some((p) => p.status === 'uncalibrated' && p.offsetMs === 0));

leader.setOffsetProfile('');
assert.equal(leader.offsetProfiles.activeId, '');
assert.equal(leader.deleteOffsetProfile(profile.id), true);
assert.equal(leader.offsetProfiles.profiles.length, 0);

console.log(
  `Verification passed: ${domIds.length} DOM IDs, ${allI18nKeys.length} i18n keys (en/zh-HK), ${assetMatches.length} sw assets, audio detection & BandSyncClient checks.`
);
