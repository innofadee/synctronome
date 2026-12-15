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

const html = readText('index.html');
const appJs = readText('js/app.js');
const swJs = readText('sw.js');

// 1. Every DOM ID referenced in js/app.js exists in index.html
const domIds = [...new Set([...appJs.matchAll(/getElementById\(['"]([A-Za-z0-9_-]+)['"]\)/g)].map((m) => m[1]))];
const missingDomIds = domIds.filter((id) => !html.includes(`id="${id}"`));
assert.deepEqual(missingDomIds, [], `Missing DOM IDs in index.html: ${missingDomIds.join(', ')}`);

// 2. Every i18n key used in HTML/app.js is defined in both en and zh-HK
const htmlI18nKeys = [
  ...html.matchAll(/data-i18n(?:-title|-placeholder|-aria)?=['"]([A-Za-z0-9_.-]+)['"]/g),
].map((m) => m[1]);
const appI18nKeys = [...appJs.matchAll(/\bt\(\s*['"]([A-Za-z0-9_.-]+)['"]/g)].map((m) => m[1]);
const allI18nKeys = [...new Set([...htmlI18nKeys, ...appI18nKeys])];

for (const lang of ['en', 'zh-HK']) {
  setActiveLanguagePref(lang);
  const missing = allI18nKeys.filter((k) => t(k) === k);
  assert.deepEqual(missing, [], `Missing ${lang} i18n keys: ${missing.join(', ')}`);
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

// 5. BandSyncClient profiles, 0ms calibration sync, and helper result routing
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
