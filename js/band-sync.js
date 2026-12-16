// Synctronome v3 — Zero-Dependency Cross-Network Band Sync (iOS <-> Android)
// Direct MQTT 3.1.1 over Secure WebSocket (WSS) — works reliably across DIFFERENT
// internet connections (4G/5G CGNAT, different Wi-Fi networks, firewalls, iOS & Android)
// with retained room state, LWT presence, NTP lowest-RTT calibration, and continuous phase-lock.

const MQTT_BROKERS = [
  { url: 'wss://broker.emqx.io:8084/mqtt', protocol: 'mqtt', label: 'EMQX' },
  { url: 'wss://broker.hivemq.com:8884/mqtt', protocol: null, label: 'HiveMQ' },
];

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const TOPIC_ROOT = 'synctronome-innofadee/v3';
const NAME_STORAGE_KEY = 'synctronome:syncName';
const OFFSET_STORAGE_KEY = 'synctronome:syncOffsetMs';
const OFFSET_PROFILES_KEY = 'synctronome:syncOffsetProfiles';
const RECENT_ROOM_KEY = 'synctronome:lastRoom';
const RECENT_ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_OFFSET_MS = 450;
const MAX_CUSTOM_PROFILES = 12;
export const MAX_BT_BATCH_PEERS = 8;

export function buildLeaderBtBatchSchedule(peers, baseMasterMs) {
  const list = Array.isArray(peers) ? peers.slice(0, MAX_BT_BATCH_PEERS) : [];
  if (list.length <= 1) {
    const leaderTimes = [baseMasterMs, baseMasterMs + 1300, baseMasterMs + 2600];
    const targetPlans = list.map((p) => ({
      id: p.id,
      name: p.name || 'Bandmate',
      times: [baseMasterMs + 600, baseMasterMs + 1900, baseMasterMs + 3200],
    }));
    const lastTime = targetPlans.length > 0 ? targetPlans[0].times[2] : leaderTimes[2];
    return {
      isBatch: false,
      leaderTimes,
      targetPlans,
      waitUntilMs: lastTime + 750,
    };
  }

  const slotMs = 750;
  const chirpsPerMember = 3;
  const memberWindowMs = slotMs * chirpsPerMember; // 2250ms
  const leaderTimes = [baseMasterMs, baseMasterMs + slotMs, baseMasterMs + slotMs * 2];
  const targetPlans = list.map((p, idx) => {
    const mStart = baseMasterMs + (idx + 1) * memberWindowMs;
    return {
      id: p.id,
      name: p.name || 'Bandmate',
      times: [mStart, mStart + slotMs, mStart + slotMs * 2],
    };
  });
  const lastPlan = targetPlans[targetPlans.length - 1];
  return {
    isBatch: true,
    leaderTimes,
    targetPlans,
    waitUntilMs: lastPlan.times[2] + 750,
  };
}
const PRESENCE_STALE_MS = 2 * 60 * 60 * 1000; // Ignore stale retained messages > 2h old

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BIBLICAL_ROOM_CODES = [
  // Biblical places (3-5 letters)
  'ZION', 'EDEN', 'CANA', 'ELIM', 'TYRE', 'ZOAR',
  'SINAI', 'HOREB', 'JUDEA', 'TABOR', 'JOPPA', 'SIDON',
  'BEREA', 'TROAS', 'CRETE', 'MALTA', 'DERBE', 'LYDDA',
  'PERGA', 'NEGEV', 'OPHIR',
  // Biblical & worship words (3-5 letters)
  'SELAH', 'PSALM', 'GRACE', 'PEACE', 'FAITH', 'GLORY',
  'LIGHT', 'TRUTH', 'MERCY', 'MANNA', 'ALTAR', 'OLIVE',
  'CEDAR', 'CHOIR', 'CROWN', 'CROSS', 'SHEMA', 'ANGEL',
  'SAINT', 'MYRRH', 'AMEN', 'ABBA', 'HARP', 'LYRE',
  'HYMN', 'LAMB', 'DOVE', 'VINE', 'HOPE', 'LOVE',
  'ROCK', 'PALM', 'ARK', 'JOY',
];
const BIBLICAL_MEMBER_NAMES = [
  'David', 'Moses', 'Noah', 'Ruth', 'Esther', 'Daniel',
  'Peter', 'Paul', 'Mary', 'Sarah', 'Hannah', 'Samuel',
  'Miriam', 'Joshua', 'Joseph', 'Jacob', 'Isaac', 'Rachel',
  'Leah', 'Aaron', 'Caleb', 'Gideon', 'Naomi', 'Martha',
  'Lydia', 'Jonah', 'Elijah', 'Elisha', 'Isaiah', 'Ezra',
  'Micah', 'Amos', 'Joel', 'Luke', 'Mark', 'John',
  'James', 'Simon', 'Philip', 'Thomas', 'Andrew', 'Stephen',
  'Silas', 'Titus', 'Timothy', 'Phoebe', 'Deborah', 'Abigail',
  'Rebekah', 'Boaz', 'Enoch', 'Abel', 'Chloe', 'Priscilla',
  'Barnabas', 'Solomon', 'Abraham', 'Nehemiah',
];
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function generateRoomCode(maxLen = 5) {
  const pool = BIBLICAL_ROOM_CODES.filter((w) => w.length >= 3 && w.length <= maxLen);
  const candidates = pool.length > 0 ? pool : BIBLICAL_ROOM_CODES;
  const recent = loadRecentRoomCode();
  const filtered =
    recent && candidates.length > 1 ? candidates.filter((w) => w !== recent) : candidates;
  return filtered[Math.floor(Math.random() * filtered.length)];
}

export function generateDefaultDisplayName() {
  return BIBLICAL_MEMBER_NAMES[Math.floor(Math.random() * BIBLICAL_MEMBER_NAMES.length)];
}

function generatePeerId() {
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeRoomCode(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

export function loadRecentRoomCode() {
  try {
    const raw = localStorage.getItem(RECENT_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const code = normalizeRoomCode(parsed?.code);
    const ts = Number(parsed?.ts || 0);
    if (code.length >= 3 && Date.now() - ts <= RECENT_ROOM_TTL_MS) {
      return code;
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveRecentRoomCode(code) {
  const clean = normalizeRoomCode(code);
  if (clean.length < 3) return;
  try {
    localStorage.setItem(RECENT_ROOM_KEY, JSON.stringify({ code: clean, ts: Date.now() }));
  } catch {
    // ignore
  }
}

export function loadSavedDisplayName() {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 20);
  } catch {
    // ignore
  }
  const picked = generateDefaultDisplayName();
  saveDisplayName(picked);
  return picked;
}

export function saveDisplayName(name) {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, String(name || '').trim().slice(0, 20));
  } catch {
    // ignore
  }
}

export function loadSavedOffsetMs() {
  try {
    const val = Number(localStorage.getItem(OFFSET_STORAGE_KEY));
    if (!Number.isNaN(val)) {
      return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(val)));
    }
  } catch {
    // ignore
  }
  return 0;
}

export function saveOffsetMs(ms) {
  try {
    localStorage.setItem(
      OFFSET_STORAGE_KEY,
      String(Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(ms))))
    );
  } catch {
    // ignore
  }
}

function clampOffset(ms) {
  const n = Number(ms);
  if (Number.isNaN(n)) return 0;
  return Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(n)));
}

function sanitizeProfileName(name, fallback = 'Listener') {
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return clean || fallback;
}

function normalizeTweetSyncStatus(raw, fallbackOffset = 0) {
  const status =
    raw && (raw.status === 'synced' || raw.status === 'failed')
      ? raw.status
      : 'uncalibrated';
  return {
    status,
    offsetMs: clampOffset(raw?.offsetMs ?? fallbackOffset),
    mode: String(raw?.mode || '').slice(0, 16),
    reason: String(raw?.reason || '').slice(0, 40),
    ts: Number(raw?.ts || 0),
  };
}

function normalizeRoomDelayKey(name) {
  return String(name || '').trim().toLowerCase().slice(0, 24);
}

function normalizeDeviceHint(hint) {
  return String(hint || '').trim().toLowerCase().slice(0, 80);
}

function normalizeSinkId(sinkId) {
  return String(sinkId || '').trim().slice(0, 160);
}

function buildDefaultOffsetStore(legacyOffset = 0) {
  const clamped = clampOffset(legacyOffset);
  if (clamped !== 0) {
    return {
      activeId: 'legacy_offset',
      profiles: [
        {
          id: 'legacy_offset',
          name: 'Custom Offset',
          offsetMs: clamped,
          builtIn: false,
          deviceHint: '',
          sinkId: '',
          calibrated: true,
        },
      ],
    };
  }
  return {
    activeId: '',
    profiles: [],
  };
}

export function loadOffsetProfiles() {
  const legacyOffset = loadSavedOffsetMs();
  const fallback = buildDefaultOffsetStore(legacyOffset);
  try {
    const raw = localStorage.getItem(OFFSET_PROFILES_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);

    // Migrate legacy { active, speaker, bluetooth } format
    if (!Array.isArray(parsed?.profiles)) {
      const profiles = [];
      const legacySpk = clampOffset(parsed?.speaker ?? legacyOffset);
      const legacyBt = clampOffset(parsed?.bluetooth ?? -160);
      if (legacySpk !== 0) {
        profiles.push({
          id: 'speaker',
          name: 'Speaker / Wired',
          offsetMs: legacySpk,
          builtIn: false,
          deviceHint: '',
          sinkId: '',
          calibrated: true,
        });
      }
      if (legacyBt !== -160) {
        profiles.push({
          id: 'bluetooth',
          name: 'Bluetooth',
          offsetMs: legacyBt,
          builtIn: false,
          deviceHint: '',
          sinkId: '',
          calibrated: true,
        });
      }
      const wantedActive = parsed?.active === 'bluetooth' ? 'bluetooth' : 'speaker';
      const activeId = profiles.some((p) => p.id === wantedActive) ? wantedActive : '';
      return { activeId, profiles };
    }

    const seenIds = new Set();
    const profiles = [];
    for (const item of parsed.profiles) {
      const id = String(item?.id || '').trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const isSpeaker = id === 'speaker';
      const isBluetooth = id === 'bluetooth';
      const offsetMs = clampOffset(item?.offsetMs ?? (isBluetooth ? -160 : 0));
      const deviceHint = normalizeDeviceHint(item?.deviceHint);
      const sinkId = normalizeSinkId(item?.sinkId);
      const calibrated = Boolean(item?.calibrated);
      // Drop untouched legacy built-in presets so fresh/uncalibrated setups stay clean
      if (isSpeaker && offsetMs === 0 && !deviceHint && !sinkId && !calibrated) {
        continue;
      }
      if (isBluetooth && offsetMs === -160 && !deviceHint && !sinkId && !calibrated) {
        continue;
      }
      profiles.push({
        id,
        name: sanitizeProfileName(
          item?.name,
          isSpeaker ? 'Speaker / Wired' : isBluetooth ? 'Bluetooth' : 'Listener'
        ),
        offsetMs,
        builtIn: false,
        deviceHint,
        sinkId,
        calibrated,
      });
    }

    const trimmed = profiles.slice(0, MAX_CUSTOM_PROFILES + 2);
    const activeId = trimmed.some((p) => p.id === parsed?.activeId)
      ? parsed.activeId
      : '';
    return { activeId, profiles: trimmed };
  } catch {
    return fallback;
  }
}

export function saveOffsetProfiles(store) {
  try {
    localStorage.setItem(OFFSET_PROFILES_KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
}

// ============================================================================
// Minimal, Spec-Compliant MQTT 3.1.1 Binary Client over Native WebSocket
// ============================================================================
function encodeRemainingLength(len) {
  const bytes = [];
  let n = len;
  do {
    let digit = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) digit |= 0x80;
    bytes.push(digit);
  } while (n > 0);
  return bytes;
}

function encodeMqttString(str) {
  const utf8 = textEncoder.encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function buildMqttPacket(headerByte, body) {
  const rem = encodeRemainingLength(body.length);
  const pkt = new Uint8Array(1 + rem.length + body.length);
  pkt[0] = headerByte;
  pkt.set(rem, 1);
  pkt.set(body, 1 + rem.length);
  return pkt;
}

function buildConnectPacket({ clientId, keepAliveSec = 25, willTopic = null, willPayload = '' }) {
  const proto = encodeMqttString('MQTT');
  const cid = encodeMqttString(clientId);
  const hasWill = Boolean(willTopic);
  const wt = hasWill ? encodeMqttString(willTopic) : new Uint8Array(0);
  const wp = hasWill ? encodeMqttString(willPayload) : new Uint8Array(0);

  const body = new Uint8Array(proto.length + 4 + cid.length + wt.length + wp.length);
  let i = 0;
  body.set(proto, i);
  i += proto.length;
  body[i++] = 4; // MQTT 3.1.1
  // CleanSession (0x02) + optional Will Flag (0x04) + Will Retain (0x20)
  body[i++] = hasWill ? 0x26 : 0x02;
  body[i++] = (keepAliveSec >> 8) & 0xff;
  body[i++] = keepAliveSec & 0xff;
  body.set(cid, i);
  i += cid.length;
  if (hasWill) {
    body.set(wt, i);
    i += wt.length;
    body.set(wp, i);
  }
  return buildMqttPacket(0x10, body);
}

function buildSubscribePacket(packetId, topicFilter) {
  const topic = encodeMqttString(topicFilter);
  const body = new Uint8Array(2 + topic.length + 1);
  body[0] = (packetId >> 8) & 0xff;
  body[1] = packetId & 0xff;
  body.set(topic, 2);
  body[2 + topic.length] = 0; // QoS 0
  return buildMqttPacket(0x82, body);
}

function buildPublishPacket(topic, payloadStr, retain = false) {
  const t = encodeMqttString(topic);
  const p = payloadStr ? textEncoder.encode(payloadStr) : new Uint8Array(0);
  const body = new Uint8Array(t.length + p.length);
  body.set(t, 0);
  body.set(p, t.length);
  const headerByte = 0x30 | (retain ? 0x01 : 0x00); // QoS 0
  return buildMqttPacket(headerByte, body);
}

const PACKET_PINGREQ = new Uint8Array([0xc0, 0x00]);
const PACKET_DISCONNECT = new Uint8Array([0xe0, 0x00]);

class MiniMqttSocket {
  constructor({ url, protocol, clientId, willTopic, willPayload = '', onMessage, onClose }) {
    this.url = url;
    this.protocol = protocol;
    this.clientId = clientId;
    this.willTopic = willTopic;
    this.willPayload = willPayload;
    this.onMessage = onMessage || (() => {});
    this.onClose = onClose || (() => {});

    this.ws = null;
    this.connected = false;
    this.closed = false;
    this.packetId = 1;
    this.keepAliveTimer = null;
    this.rxBuffer = new Uint8Array(0);
    this._subWaiters = new Map();
  }

  connect(timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          this.close(false);
          reject(err);
        } else {
          resolve();
        }
      };

      const timer = setTimeout(() => done(new Error('Broker connection timed out')), timeoutMs);

      try {
        this.ws = this.protocol
          ? new WebSocket(this.url, this.protocol)
          : new WebSocket(this.url);
        this.ws.binaryType = 'arraybuffer';
      } catch (err) {
        done(err);
        return;
      }

      this._onConnAck = (returnCode) => {
        if (returnCode === 0) {
          this.connected = true;
          this.keepAliveTimer = setInterval(() => {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              try {
                this.ws.send(PACKET_PINGREQ);
              } catch {
                // ignore
              }
            }
          }, 15000);
          done(null);
        } else {
          done(new Error(`MQTT CONNACK rejected (${returnCode})`));
        }
      };

      this.ws.onopen = () => {
        try {
          this.ws.send(
            buildConnectPacket({
              clientId: this.clientId,
              keepAliveSec: 25,
              willTopic: this.willTopic,
              willPayload: this.willPayload,
            })
          );
        } catch (err) {
          done(err);
        }
      };

      this.ws.onerror = () => {
        done(new Error('WebSocket connection error'));
      };

      this.ws.onclose = () => {
        const wasConnected = this.connected;
        this.connected = false;
        clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = null;
        if (!settled) {
          done(new Error('WebSocket closed before CONNACK'));
        } else if (wasConnected && !this.closed) {
          this.onClose();
        }
      };

      this.ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          this._handleBytes(new Uint8Array(ev.data));
        } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
          ev.data.arrayBuffer().then((ab) => this._handleBytes(new Uint8Array(ab)));
        }
      };
    });
  }

  subscribe(topicFilter, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Socket not open'));
        return;
      }
      const id = this.packetId;
      this.packetId = (this.packetId % 65535) + 1;
      const timer = setTimeout(() => {
        this._subWaiters.delete(id);
        resolve(); // proceed even if SUBACK delayed
      }, timeoutMs);
      this._subWaiters.set(id, () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.send(buildSubscribePacket(id, topicFilter));
    });
  }

  publish(topic, payloadStr, retain = false) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(buildPublishPacket(topic, payloadStr, retain));
      return true;
    } catch {
      return false;
    }
  }

  close(graceful = true) {
    this.closed = true;
    this.connected = false;
    clearInterval(this.keepAliveTimer);
    this.keepAliveTimer = null;
    this._subWaiters.clear();
    if (this.ws) {
      try {
        if (graceful && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(PACKET_DISCONNECT);
        }
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  _handleBytes(chunk) {
    // Append chunk to rxBuffer so split/concatenated MQTT frames are parsed cleanly
    const merged = new Uint8Array(this.rxBuffer.length + chunk.length);
    merged.set(this.rxBuffer, 0);
    merged.set(chunk, this.rxBuffer.length);

    let offset = 0;
    while (offset + 2 <= merged.length) {
      const headerByte = merged[offset];
      let multiplier = 1;
      let remLen = 0;
      let idx = offset + 1;
      let decoded = false;

      while (idx < merged.length) {
        const b = merged[idx++];
        remLen += (b & 0x7f) * multiplier;
        if ((b & 0x80) === 0) {
          decoded = true;
          break;
        }
        multiplier *= 128;
        if (multiplier > 128 * 128 * 128) break;
      }

      if (!decoded) break;
      const packetEnd = idx + remLen;
      if (packetEnd > merged.length) break;

      this._dispatchPacket(headerByte, merged.subarray(idx, packetEnd));
      offset = packetEnd;
    }

    this.rxBuffer = offset < merged.length ? merged.slice(offset) : new Uint8Array(0);
  }

  _dispatchPacket(headerByte, body) {
    const type = headerByte >> 4;
    const flags = headerByte & 0x0f;

    if (type === 2 && body.length >= 2) {
      // CONNACK
      this._onConnAck?.(body[1]);
    } else if (type === 9 && body.length >= 2) {
      // SUBACK
      const id = (body[0] << 8) | body[1];
      const fn = this._subWaiters.get(id);
      if (fn) {
        this._subWaiters.delete(id);
        fn();
      }
    } else if (type === 3 && body.length >= 2) {
      // PUBLISH
      const qos = (flags >> 1) & 0x03;
      const retain = Boolean(flags & 0x01);
      const topicLen = (body[0] << 8) | body[1];
      if (2 + topicLen > body.length) return;
      const topic = textDecoder.decode(body.subarray(2, 2 + topicLen));
      let payloadStart = 2 + topicLen;
      if (qos > 0) payloadStart += 2; // skip packetId if QoS 1/2
      const payload =
        payloadStart < body.length ? textDecoder.decode(body.subarray(payloadStart)) : '';
      this.onMessage(topic, payload, retain);
    }
  }
}

// ============================================================================
// BandSyncClient
// ============================================================================
export class BandSyncClient {
  constructor({
    onStatusChange,
    onRemoteStart,
    onRemoteStop,
    onRemoteState,
    onPhaseSync,
    onOffsetChange,
    onRemoteSetlist,
    onCalibrationRequest,
    onBtCalChirps,
    onBtCalResult,
    onBtCalError,
    onLeaderBtCalReq,
    onLeaderBtCalCancel,
    onLeaderBtCalChirps,
    onLeaderBtCalResult,
    onLeaderBtCalError,
    onSyncCheck,
    onSyncCheckStop,
    onRemoteRamp,
    onRemoteLiveCue,
    onOfferRoomDelay,
    onKicked,
    getLocalStateSnapshot,
    getLocalSetlistSnapshot,
    getLiveTransportAnchor,
  } = {}) {
    this.onStatusChange = onStatusChange || (() => {});
    this.onRemoteStart = onRemoteStart || (() => {});
    this.onRemoteStop = onRemoteStop || (() => {});
    this.onRemoteState = onRemoteState || (() => {});
    this.onPhaseSync = onPhaseSync || (() => {});
    this.onOffsetChange = onOffsetChange || (() => {});
    this.onRemoteSetlist = onRemoteSetlist || (() => {});
    this.onCalibrationRequest = onCalibrationRequest || (() => {});
    this.onBtCalChirps = onBtCalChirps || (() => {});
    this.onBtCalResult = onBtCalResult || (() => {});
    this.onBtCalError = onBtCalError || (() => {});
    this.onLeaderBtCalReq = onLeaderBtCalReq || (() => {});
    this.onLeaderBtCalCancel = onLeaderBtCalCancel || (() => {});
    this.onLeaderBtCalChirps = onLeaderBtCalChirps || (() => {});
    this.onLeaderBtCalResult = onLeaderBtCalResult || (() => {});
    this.onLeaderBtCalError = onLeaderBtCalError || (() => {});
    this.onSyncCheck = onSyncCheck || (() => {});
    this.onSyncCheckStop = onSyncCheckStop || (() => {});
    this.onRemoteRamp = onRemoteRamp || (() => {});
    this.onRemoteLiveCue = onRemoteLiveCue || (() => {});
    this.onOfferRoomDelay = onOfferRoomDelay || (() => {});
    this.onKicked = onKicked || (() => {});
    this.getLocalStateSnapshot = getLocalStateSnapshot || (() => ({}));
    this.getLocalSetlistSnapshot = getLocalSetlistSnapshot || (() => null);
    this.getLiveTransportAnchor = getLiveTransportAnchor || null;

    this.mqtt = null;
    this.brokerLabel = '';
    this.roomCode = null;
    this.topicPrefix = null;
    this.selfId = generatePeerId();
    this.displayName = loadSavedDisplayName();
    this.offsetProfiles = loadOffsetProfiles();
    const activeProf = this._getActiveProfile();
    this.latencyOffsetMs = activeProf ? activeProf.offsetMs : 0;
    this.selfTweetSync = this._buildProfileTweetSync(activeProf);
    this.roomDelays = new Map(); // normalizedName -> { name, status, offsetMs, mode, reason, ts }
    this._blockedPeerUntil = new Map(); // peerId -> expiry timestamp for kicked members
    this._offeredRoomDelayKey = '';

    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'connected' | 'error'
    this.errorMessage = '';
    this.isSearchingRoom = false;
    this._searchTimerId = null;
    this._reconnectTimerId = null;
    this._reconnectAttempt = 0;
    this._presenceIntervalId = null;
    this._asCreator = false;

    this.leaderId = null;
    this.leaderEpoch = 0;
    this.peers = new Map(); // peerId -> { id, name, lastSeenWall }
    this.rtcPeers = new Map(); // peerId -> { pc, ctrlChannel, clockChannel, connId, pendingIce, ntpResetDone }
    this._rtcRetryCount = 0;
    this._rtcRetryTimerId = null;

    // NTP clock offset + crystal skew estimation: masterPerfNow = localPerfNow + getEffectiveClockOffsetMs()
    this.clockOffsetMs = 0;
    this.clockOffsetBaseMs = 0;
    this.clockOffsetBasePerfMs = 0;
    this.clockSkewRate = 0; // dimensionless slope (ms per ms), bounded to +/-500ppm
    this.hasClockSync = false;
    this.bestRttMs = null;
    this.clockJitterMs = null;
    this.lastPhaseErrorMs = null;
    this._lastSyncedOffsetMs = null;
    this.ntpSamples = [];
    this.ntpBurstTimers = [];
    this.ntpIntervalId = null;

    // Leader periodic heartbeat timer & dedup counters
    this.heartbeatIntervalId = null;
    this._msgSeq = 0;
    this._lastAppliedTransportKey = '';
    this._lastAppliedHeartbeatKey = '';

    // Leader's active transport timeline anchor (or last received on follower)
    this.transportSeq = 0;
    this.activeTransport = null; // { id, isPlaying, anchorMasterMs, anchorBeat, sentMasterMs, resetPhase }
  }

  get isConnected() {
    return this.status === 'connected' && this.mqtt !== null && this.mqtt.connected;
  }

  get isLeader() {
    return this.isConnected && this.leaderId === this.selfId;
  }

  get hasActiveLeader() {
    if (!this.isConnected || !this.leaderId) return false;
    return this.leaderId === this.selfId || this.peers.has(this.leaderId);
  }

  get isLeaderPlaying() {
    return Boolean(this.activeTransport && this.activeTransport.isPlaying);
  }

  get isP2pActive() {
    if (!this.isConnected) return false;
    if (this.isLeader) {
      for (const entry of this.rtcPeers.values()) {
        if (
          entry.clockChannel?.readyState === 'open' ||
          entry.ctrlChannel?.readyState === 'open'
        ) {
          return true;
        }
      }
      return false;
    }
    if (!this.leaderId) return false;
    const entry = this.rtcPeers.get(this.leaderId);
    return Boolean(
      entry &&
        (entry.clockChannel?.readyState === 'open' ||
          entry.ctrlChannel?.readyState === 'open')
    );
  }

  setDisplayName(name) {
    const clean = String(name || '').trim().slice(0, 20) || generateDefaultDisplayName();
    this.displayName = clean;
    saveDisplayName(clean);
    if (this.isConnected) {
      this._publishPresence();
      this._publishBroadcast({
        t: 'hello',
        name: this.displayName,
        leaderId: this.leaderId,
        leaderEpoch: this.leaderEpoch,
        tweetSync: this.selfTweetSync,
      });
    }
    this._emitStatus();
  }

  _getActiveProfile() {
    if (!this.offsetProfiles.activeId) return null;
    const found = this.offsetProfiles.profiles.find(
      (p) => p.id === this.offsetProfiles.activeId
    );
    if (found) return found;
    this.offsetProfiles.activeId = '';
    return null;
  }

  _buildProfileTweetSync(profile) {
    if (profile?.calibrated) {
      return normalizeTweetSyncStatus({
        status: 'synced',
        offsetMs: profile.offsetMs,
        mode: 'bt',
        ts: Date.now(),
      });
    }
    return normalizeTweetSyncStatus({ status: 'uncalibrated', offsetMs: profile?.offsetMs ?? 0 });
  }

  _recordRoomDelay(name, tweetSync) {
    const key = normalizeRoomDelayKey(name);
    if (!key) return;
    const clean = normalizeTweetSyncStatus(tweetSync);
    if (clean.status === 'uncalibrated') return;
    const prev = this.roomDelays.get(key);
    if (!prev || clean.ts >= (prev.ts || 0)) {
      this.roomDelays.set(key, {
        name: String(name || '').slice(0, 20),
        ...clean,
      });
    }
  }

  _serializeRoomDelays() {
    const out = {};
    for (const [key, val] of this.roomDelays.entries()) {
      out[key] = { ...val };
    }
    return out;
  }

  _applyRoomDelays(delaysObj) {
    if (!delaysObj || typeof delaysObj !== 'object') return;
    for (const [rawKey, item] of Object.entries(delaysObj)) {
      const key = normalizeRoomDelayKey(item?.name || rawKey);
      if (!key || !item) continue;
      this._recordRoomDelay(item.name || rawKey, item);
      for (const peer of this.peers.values()) {
        if (normalizeRoomDelayKey(peer.name) === key) {
          const clean = normalizeTweetSyncStatus(item);
          if (!peer.tweetSync || clean.ts >= (peer.tweetSync.ts || 0)) {
            peer.tweetSync = clean;
          }
        }
      }
    }
    this._maybeOfferSelfRoomDelay();
  }

  _maybeOfferSelfRoomDelay() {
    if (!this.isConnected || this.isLeader) return;
    if (this.selfTweetSync && this.selfTweetSync.status === 'synced') return;
    const selfKey = normalizeRoomDelayKey(this.displayName);
    if (!selfKey || this._offeredRoomDelayKey === selfKey) return;
    const saved = this.roomDelays.get(selfKey);
    if (!saved || saved.status !== 'synced') return;
    this._offeredRoomDelayKey = selfKey;
    this.onOfferRoomDelay({
      name: this.displayName,
      offsetMs: clampOffset(saved.offsetMs),
      mode: saved.mode || 'bt',
      roomCode: this.roomCode || '',
    });
  }

  setTweetSyncStatus({ status = 'synced', offsetMs = this.latencyOffsetMs, mode = '', reason = '' } = {}) {
    const clean = normalizeTweetSyncStatus({
      status,
      offsetMs,
      mode,
      reason,
      ts: Date.now(),
    });
    this.selfTweetSync = clean;
    if (clean.status === 'synced') {
      const active = this._getActiveProfile();
      if (active) {
        active.calibrated = true;
        saveOffsetProfiles(this.offsetProfiles);
      }
    }
    this._recordRoomDelay(this.displayName, clean);
    if (this.isConnected) {
      this._publishPresence();
      this._publishBroadcast({ t: 'tweet-status', tweetSync: clean });
      if (this.isLeader) {
        this._publishRetainedRoomState();
      }
    }
    this._emitStatus();
  }

  reportPeerTweetSync(peerId, { status = 'synced', offsetMs = 0, mode = '', reason = '' } = {}) {
    const peer = this.peers.get(peerId);
    const clean = normalizeTweetSyncStatus({
      status,
      offsetMs,
      mode,
      reason,
      ts: Date.now(),
    });
    if (peer) {
      peer.tweetSync = clean;
      this._recordRoomDelay(peer.name, clean);
    }
    if (this.isConnected && this.isLeader) {
      const delays = this._serializeRoomDelays();
      this._publishBroadcast({ t: 'room-delays', delays });
      this._publishRetainedRoomState();
    }
    this._emitStatus();
  }

  _applyActiveProfileOffset() {
    const active = this._getActiveProfile();
    this.latencyOffsetMs = active ? active.offsetMs : 0;
    this.selfTweetSync = this._buildProfileTweetSync(active);
    saveOffsetProfiles(this.offsetProfiles);
    saveOffsetMs(this.latencyOffsetMs);
    this.onOffsetChange(this.latencyOffsetMs);
    if (this.isConnected) {
      this._publishPresence();
    }
    if (!this.isLeader && this.activeTransport?.isPlaying) {
      this._emitPhaseSync(null);
    }
    this._emitStatus();
  }

  setOffsetProfile(profileId) {
    if (!profileId) {
      if (!this.offsetProfiles.activeId && this.latencyOffsetMs === 0) return false;
      this.offsetProfiles.activeId = '';
      this._applyActiveProfileOffset();
      return true;
    }
    const target = this.offsetProfiles.profiles.find((p) => p.id === profileId);
    if (!target || this.offsetProfiles.activeId === target.id) return false;
    this.offsetProfiles.activeId = target.id;
    this._applyActiveProfileOffset();
    return true;
  }

  addOffsetProfile(
    name,
    initialOffsetMs = this.latencyOffsetMs,
    deviceHint = '',
    sinkId = '',
    calibrated = false
  ) {
    if (this.offsetProfiles.profiles.length >= MAX_CUSTOM_PROFILES + 2) {
      return null;
    }
    const id = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const profile = {
      id,
      name: sanitizeProfileName(name, 'Bluetooth Earbuds'),
      offsetMs: clampOffset(initialOffsetMs),
      builtIn: false,
      deviceHint: normalizeDeviceHint(deviceHint),
      sinkId: normalizeSinkId(sinkId),
      calibrated: Boolean(calibrated),
    };
    this.offsetProfiles.profiles.push(profile);
    this.offsetProfiles.activeId = id;
    this._applyActiveProfileOffset();
    return { ...profile };
  }

  renameOffsetProfile(profileId, newName) {
    const target = this.offsetProfiles.profiles.find((p) => p.id === profileId);
    if (!target) return false;
    target.name = sanitizeProfileName(newName, target.name);
    saveOffsetProfiles(this.offsetProfiles);
    this._emitStatus();
    return true;
  }

  deleteOffsetProfile(profileId) {
    const idx = this.offsetProfiles.profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) return false;
    this.offsetProfiles.profiles.splice(idx, 1);
    if (this.offsetProfiles.activeId === profileId) {
      this.offsetProfiles.activeId = '';
      this._applyActiveProfileOffset();
    } else {
      saveOffsetProfiles(this.offsetProfiles);
      this._emitStatus();
    }
    return true;
  }

  bindDeviceHintToActiveProfile(deviceHint, sinkId = '') {
    const active = this._getActiveProfile();
    if (!active) return '';
    const norm = normalizeDeviceHint(deviceHint);
    const cleanSink = normalizeSinkId(sinkId);
    if (norm || cleanSink) {
      // Unbind the same hint/sink from other profiles so matching remains unambiguous
      for (const p of this.offsetProfiles.profiles) {
        if (p.id === active.id) continue;
        if (norm && p.deviceHint === norm) p.deviceHint = '';
        if (cleanSink && cleanSink !== 'default' && p.sinkId === cleanSink) p.sinkId = '';
      }
    }
    active.deviceHint = norm;
    active.sinkId = norm ? cleanSink : '';
    saveOffsetProfiles(this.offsetProfiles);
    this._emitStatus();
    return active.deviceHint;
  }

  matchProfileForDevice(deviceLabel, sinkId = '') {
    const cleanSink = normalizeSinkId(sinkId);
    if (cleanSink && cleanSink !== 'default') {
      const bySink = this.offsetProfiles.profiles.find((p) => p.sinkId && p.sinkId === cleanSink);
      if (bySink) return bySink;
    }
    const norm = normalizeDeviceHint(deviceLabel);
    if (!norm) return null;
    return (
      this.offsetProfiles.profiles.find(
        (p) => p.deviceHint && (p.deviceHint === norm || norm.includes(p.deviceHint))
      ) || null
    );
  }

  upsertAutoBtProfile({
    profileId = '',
    name = '',
    offsetMs = 0,
    deviceHint = '',
    sinkId = '',
    calibrated = true,
  } = {}) {
    const cleanHint = normalizeDeviceHint(deviceHint);
    const cleanSink = normalizeSinkId(sinkId);
    const cleanOffset = clampOffset(offsetMs);
    const desiredName = String(name || '').trim();

    let target = profileId
      ? this.offsetProfiles.profiles.find((p) => p.id === profileId) || null
      : null;

    if (!target && (cleanHint || (cleanSink && cleanSink !== 'default'))) {
      target = this.matchProfileForDevice(deviceHint, cleanSink);
    }
    if (!target && desiredName) {
      const normName = desiredName.toLowerCase();
      target =
        this.offsetProfiles.profiles.find(
          (p) => p.name.toLowerCase() === normName
        ) || null;
    }

    if (target) {
      target.offsetMs = cleanOffset;
      target.calibrated = Boolean(calibrated);
      if (cleanHint || (cleanSink && cleanSink !== 'default')) {
        for (const p of this.offsetProfiles.profiles) {
          if (p.id === target.id) continue;
          if (cleanHint && p.deviceHint === cleanHint) p.deviceHint = '';
          if (cleanSink && cleanSink !== 'default' && p.sinkId === cleanSink) p.sinkId = '';
        }
        if (cleanHint) target.deviceHint = cleanHint;
        if (cleanSink && cleanSink !== 'default') target.sinkId = cleanSink;
      }
      this.offsetProfiles.activeId = target.id;
      this._applyActiveProfileOffset();
      return { profile: { ...target }, created: false };
    }

    if (this.offsetProfiles.profiles.length < MAX_CUSTOM_PROFILES + 2) {
      const id = `lp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      if (cleanHint || (cleanSink && cleanSink !== 'default')) {
        for (const p of this.offsetProfiles.profiles) {
          if (cleanHint && p.deviceHint === cleanHint) p.deviceHint = '';
          if (cleanSink && cleanSink !== 'default' && p.sinkId === cleanSink) p.sinkId = '';
        }
      }
      const created = {
        id,
        name: sanitizeProfileName(desiredName || deviceHint, 'Bluetooth'),
        offsetMs: cleanOffset,
        builtIn: false,
        deviceHint: cleanHint,
        sinkId: cleanHint ? cleanSink : '',
        calibrated: Boolean(calibrated),
      };
      this.offsetProfiles.profiles.push(created);
      this.offsetProfiles.activeId = id;
      this._applyActiveProfileOffset();
      return { profile: { ...created }, created: true };
    }

    const fallbackBt = this.offsetProfiles.profiles[0] || null;
    if (fallbackBt) {
      fallbackBt.offsetMs = cleanOffset;
      fallbackBt.calibrated = Boolean(calibrated);
      this.offsetProfiles.activeId = fallbackBt.id;
      this._applyActiveProfileOffset();
      return { profile: { ...fallbackBt }, created: false };
    }
    return { profile: null, created: false };
  }

  setLatencyOffsetMs(ms) {
    const clamped = clampOffset(ms);
    this.latencyOffsetMs = clamped;
    const active = this._getActiveProfile();
    if (active) {
      active.offsetMs = clamped;
      if (clamped === 0) {
        active.calibrated = false;
        this.selfTweetSync = this._buildProfileTweetSync(active);
        if (this.isConnected) {
          this._publishPresence();
        }
      }
    }
    saveOffsetProfiles(this.offsetProfiles);
    saveOffsetMs(clamped);
    this.onOffsetChange(this.latencyOffsetMs);
    if (!this.isLeader && this.activeTransport?.isPlaying) {
      this._emitPhaseSync(null);
    }
    this._emitStatus();
  }

  setLastPhaseErrorMs(ms) {
    this.lastPhaseErrorMs = typeof ms === 'number' ? Math.round(ms) : null;
  }

  getSnapshot() {
    const peerList = Array.from(this.peers.values()).map((p) => {
      const fallback = this.roomDelays.get(normalizeRoomDelayKey(p.name));
      const tweetSync =
        p.tweetSync && p.tweetSync.status !== 'uncalibrated'
          ? { ...p.tweetSync }
          : fallback
          ? normalizeTweetSyncStatus(fallback)
          : { status: 'uncalibrated', offsetMs: 0, mode: '', reason: '', ts: 0 };
      return {
        id: p.id,
        name: p.name,
        isLeader: p.id === this.leaderId,
        tweetSync,
      };
    });
    return {
      status: this.status,
      errorMessage: this.errorMessage,
      isSearchingRoom: this.isSearchingRoom,
      brokerLabel: this.brokerLabel,
      roomCode: this.roomCode,
      selfId: this.selfId,
      displayName: this.displayName,
      selfTweetSync: { ...this.selfTweetSync },
      roomDelays: this._serializeRoomDelays(),
      isLeader: this.isLeader,
      leaderId: this.leaderId,
      hasActiveLeader: this.hasActiveLeader,
      isLeaderPlaying: this.isLeaderPlaying,
      hasClockSync: this.isLeader || this.hasClockSync,
      transportMode: this.isP2pActive ? 'p2p' : 'relay',
      peers: peerList,
      peerCount: peerList.length,
      rttMs: this.bestRttMs,
      jitterMs: this.clockJitterMs,
      phaseErrorMs: this.lastPhaseErrorMs,
      latencyOffsetMs: this.latencyOffsetMs,
      offsetProfile: this.offsetProfiles.activeId,
      activeOffsetProfile: (() => {
        const active = this._getActiveProfile();
        return active ? { ...active } : null;
      })(),
      offsetProfiles: this.offsetProfiles.profiles.map((p) => ({ ...p })),
    };
  }

  _emitStatus() {
    this.onStatusChange(this.getSnapshot());
  }

  _publishBroadcast(msg) {
    const envelope = { ...msg, from: this.selfId };
    const raw = JSON.stringify(envelope);
    if (this.isLeader) {
      for (const entry of this.rtcPeers.values()) {
        if (entry.ctrlChannel?.readyState === 'open') {
          try {
            entry.ctrlChannel.send(raw);
          } catch {
            // fallback handled by MQTT publish below
          }
        }
      }
    }
    if (!this.mqtt || !this.mqtt.connected || !this.topicPrefix) return;
    this.mqtt.publish(`${this.topicPrefix}/m`, raw, false);
  }

  _publishDirect(targetPeerId, msg, preferClock = false) {
    if (!targetPeerId) return;
    const envelope = { ...msg, from: this.selfId };
    const raw = JSON.stringify(envelope);

    const rtcEntry = this.rtcPeers.get(targetPeerId);
    if (rtcEntry) {
      const ch = preferClock
        ? rtcEntry.clockChannel?.readyState === 'open'
          ? rtcEntry.clockChannel
          : rtcEntry.ctrlChannel?.readyState === 'open'
          ? rtcEntry.ctrlChannel
          : null
        : rtcEntry.ctrlChannel?.readyState === 'open'
        ? rtcEntry.ctrlChannel
        : null;
      if (ch) {
        try {
          ch.send(raw);
          return;
        } catch {
          // fall through to MQTT
        }
      }
    }

    if (!this.mqtt || !this.mqtt.connected || !this.topicPrefix) return;
    this.mqtt.publish(`${this.topicPrefix}/d/${targetPeerId}`, raw, false);
  }

  _publishPresence() {
    if (!this.mqtt || !this.mqtt.connected || !this.topicPrefix) return;
    this.mqtt.publish(
      `${this.topicPrefix}/p/${this.selfId}`,
      JSON.stringify({
        id: this.selfId,
        name: this.displayName,
        tweetSync: this.selfTweetSync,
        wallTs: Date.now(),
      }),
      true
    );
  }

  _publishRetainedRoomState() {
    if (!this.isLeader || !this.mqtt || !this.mqtt.connected || !this.topicPrefix) return;
    this.mqtt.publish(
      `${this.topicPrefix}/r`,
      JSON.stringify({
        from: this.selfId,
        leaderId: this.leaderId,
        leaderEpoch: this.leaderEpoch,
        leaderName: this.displayName,
        state: this.getLocalStateSnapshot(),
        transport: this._snapshotActiveTransport(),
        delays: this._serializeRoomDelays(),
        wallTs: Date.now(),
      }),
      true
    );
  }

  async createRoom({ saveRecent = true } = {}) {
    const code = generateRoomCode(5);
    if (saveRecent) saveRecentRoomCode(code);
    await this._connect(code, true);
    return code;
  }

  async joinRoom(rawCode) {
    const code = normalizeRoomCode(rawCode);
    if (code.length < 3) {
      this.status = 'error';
      this.errorMessage = 'Enter a valid room code (at least 3 characters).';
      this._emitStatus();
      return false;
    }
    saveRecentRoomCode(code);
    await this._connect(code, false);
    return this.isConnected;
  }

  async _connect(code, asCreator, isReconnect = false) {
    if (!isReconnect) {
      this.leaveRoom(true);
      this.roomCode = code;
      this.topicPrefix = `${TOPIC_ROOT}/${code}`;
      this._asCreator = asCreator;
      this._reconnectAttempt = 0;
      this.leaderId = asCreator ? this.selfId : null;
      this.leaderEpoch = asCreator ? 1 : 0;
      this.peers.clear();
      this.roomDelays.clear();
      this._offeredRoomDelayKey = '';
      this.activeTransport = null;
      this._resetNtp();
    }

    this.status = 'connecting';
    this.errorMessage = '';
    this.isSearchingRoom = !asCreator;
    this._emitStatus();

    const willTopic = `${this.topicPrefix}/p/${this.selfId}`;
    let connectedClient = null;
    let connectedBroker = null;

    for (const broker of MQTT_BROKERS) {
      const client = new MiniMqttSocket({
        url: broker.url,
        protocol: broker.protocol,
        clientId: `sync-${this.selfId}-${Math.random().toString(36).slice(2, 6)}`,
        willTopic,
        willPayload: '',
        onMessage: (topic, payload, retain) => this._handleRawTopic(topic, payload, retain),
        onClose: () => this._handleUnexpectedDisconnect(),
      });
      try {
        await client.connect(6000);
        // Guard against user having left room during async connect
        if (this.roomCode !== code) {
          client.close(true);
          return;
        }
        connectedClient = client;
        connectedBroker = broker;
        break;
      } catch {
        client.close(false);
      }
    }

    if (!connectedClient) {
      this.status = 'error';
      this.isSearchingRoom = false;
      this.errorMessage =
        'Could not reach Band Sync relay. Check your internet connection and try again.';
      this.mqtt = null;
      this._emitStatus();
      return;
    }

    this.mqtt = connectedClient;
    this.brokerLabel = connectedBroker.label;
    this._reconnectAttempt = 0;

    // Subscribe to all room subtopics before announcing presence
    await this.mqtt.subscribe(`${this.topicPrefix}/#`);
    if (this.roomCode !== code) return;

    this.status = 'connected';

    // Publish online presence (retained + auto-cleared by LWT on disconnect)
    this._publishPresence();
    this._startPresenceRefresh();

    // Introduce ourselves to anyone already in the room
    this._publishBroadcast({
      t: 'hello',
      name: this.displayName,
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      tweetSync: this.selfTweetSync,
    });

    if (this.isLeader) {
      this.isSearchingRoom = false;
      this.bestRttMs = 0;
      this.clockJitterMs = 0;
      this.hasClockSync = true;
      this._publishRetainedRoomState();
      this._startLeaderHeartbeat();
    } else {
      // Give retained messages + live leader replies 3.5s before showing "No active leader"
      clearTimeout(this._searchTimerId);
      this._searchTimerId = setTimeout(() => {
        if (this.isSearchingRoom) {
          this.isSearchingRoom = false;
          this._emitStatus();
        }
      }, 3500);
    }

    this._emitStatus();
  }

  _handleUnexpectedDisconnect() {
    if (!this.roomCode || this.status === 'disconnected') return;
    this._stopNtpLoop();
    this._stopLeaderHeartbeat();
    this._stopPresenceRefresh();
    this._closeAllRtc();
    this.mqtt = null;
    this.status = 'connecting';
    this.errorMessage = 'Reconnecting to Band Sync...';
    this._emitStatus();

    const delayMs = Math.min(5000, 1500 * (this._reconnectAttempt + 1));
    this._reconnectAttempt += 1;
    clearTimeout(this._reconnectTimerId);
    this._reconnectTimerId = setTimeout(() => {
      if (this.roomCode) {
        this._connect(this.roomCode, this.isLeader || this._asCreator, true);
      }
    }, delayMs);
  }

  _handleRawTopic(topic, payload, retain) {
    if (!this.topicPrefix || !topic.startsWith(`${this.topicPrefix}/`)) return;
    const sub = topic.slice(this.topicPrefix.length + 1);

    // 1. Peer Presence: p/<peerId>
    if (sub.startsWith('p/')) {
      const peerId = sub.slice(2);
      if (!peerId || peerId === this.selfId) return;

      if (!payload) {
        // Presence cleared (peer left or LWT fired)
        this._closeRtcPeer(peerId);
        if (this.peers.delete(peerId)) {
          if (peerId === this.leaderId) {
            this._onLeaderLeft();
          }
          this._emitStatus();
        }
        return;
      }

      try {
        const data = JSON.parse(payload);
        if (retain && data.wallTs && Date.now() - data.wallTs > PRESENCE_STALE_MS) {
          return;
        }
        const isNew = !this.peers.has(peerId);
        const existing = this.peers.get(peerId);
        const name = String(data.name || 'Bandmate').slice(0, 20);
        const incomingTs = data.tweetSync ? normalizeTweetSyncStatus(data.tweetSync) : null;
        if (incomingTs) this._recordRoomDelay(name, incomingTs);
        const mergedTs =
          incomingTs && (!existing?.tweetSync || incomingTs.ts >= (existing.tweetSync.ts || 0))
            ? incomingTs
            : existing?.tweetSync || this.roomDelays.get(normalizeRoomDelayKey(name)) || null;
        this.peers.set(peerId, {
          id: peerId,
          name,
          lastSeenWall: Date.now(),
          tweetSync: mergedTs,
        });
        if (isNew && this.isLeader) {
          this._sendWelcomeTo(peerId);
        } else if (!this.isLeader && peerId === this.leaderId && !this.hasClockSync) {
          this._startNtpSync();
        }
        this._emitStatus();
      } catch {
        // ignore malformed presence
      }
      return;
    }

    // 2. Retained Room Snapshot: r
    if (sub === 'r') {
      if (!payload) return;
      try {
        const data = JSON.parse(payload);
        if (data.from === this.selfId) return;
        if (retain && data.wallTs && Date.now() - data.wallTs > PRESENCE_STALE_MS) {
          return;
        }
        if (data.leaderId && data.leaderId !== this.selfId) {
          // Only adopt retained leader if they are actually present (or message is live)
          if (!retain || this.peers.has(data.leaderId)) {
            this._maybeAdoptLeader(data.leaderId, data.leaderEpoch);
            if (!this.isLeader && data.leaderId === this.leaderId) {
              this.isSearchingRoom = false;
              if (data.delays) this._applyRoomDelays(data.delays);
              if (data.state) this.onRemoteState(data.state);
              if (data.transport) {
                this._applyRemoteTransport(data.transport, data.state, true);
              }
              this._emitStatus();
            }
          } else {
            // Presence packet might arrive right after 'r'; remember candidate briefly
            this._pendingRetainedRoom = data;
            setTimeout(() => {
              if (
                this._pendingRetainedRoom === data &&
                !this.isLeader &&
                this.peers.has(data.leaderId)
              ) {
                this._maybeAdoptLeader(data.leaderId, data.leaderEpoch);
                this.isSearchingRoom = false;
                if (data.delays) this._applyRoomDelays(data.delays);
                if (data.state) this.onRemoteState(data.state);
                if (data.transport) {
                  this._applyRemoteTransport(data.transport, data.state, true);
                }
                this._emitStatus();
              }
            }, 350);
          }
        }
      } catch {
        // ignore
      }
      return;
    }

    // 3. Direct messages for us: d/<selfId>
    if (sub.startsWith('d/')) {
      const targetId = sub.slice(2);
      if (targetId !== this.selfId || !payload) return;
      try {
        const msg = JSON.parse(payload);
        if (!msg || !msg.from || msg.from === this.selfId) return;
        this._handleSyncMessage(msg, msg.from);
      } catch {
        // ignore
      }
      return;
    }

    // 4. Broadcast messages: m
    if (sub === 'm' && payload) {
      try {
        const msg = JSON.parse(payload);
        if (!msg || !msg.from || msg.from === this.selfId) return;
        this._handleSyncMessage(msg, msg.from);
      } catch {
        // ignore
      }
    }
  }

  _onLeaderLeft() {
    this._stopNtpLoop();
    this._clearRtcRetry();
    this._closeAllRtc();
    this.bestRttMs = null;
    this.clockJitterMs = null;
    this.hasClockSync = false;
    this.isSearchingRoom = false;
    if (this.activeTransport?.isPlaying) {
      this.activeTransport = null;
      this.onRemoteStop();
    }
  }

  _sendWelcomeTo(peerId) {
    const activeSetlist = this.isLeader ? this.getLocalSetlistSnapshot() : null;
    this._publishDirect(peerId, {
      t: 'welcome',
      name: this.displayName,
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      tweetSync: this.selfTweetSync,
      delays: this.isLeader ? this._serializeRoomDelays() : null,
      state: this.isLeader ? this.getLocalStateSnapshot() : null,
      transport: this.isLeader ? this._snapshotActiveTransport() : null,
      setlist: activeSetlist && Array.isArray(activeSetlist.songs) && activeSetlist.songs.length > 0 ? activeSetlist : null,
    });
  }

  _snapshotActiveTransport() {
    if (!this.activeTransport) return null;
    const snap = {
      ...this.activeTransport,
      resetPhase: false,
      sentMasterMs: performance.now(),
    };
    if (this.isLeader && snap.isPlaying && this.getLiveTransportAnchor) {
      const live = this.getLiveTransportAnchor();
      if (live && typeof live.anchorMasterMs === 'number') {
        snap.anchorMasterMs = live.anchorMasterMs;
        snap.anchorBeat = Math.round(live.anchorBeat || 0);
      }
    }
    return snap;
  }

  _maybeAdoptLeader(leaderId, leaderEpoch) {
    if (!leaderId) return false;
    const incomingEpoch = Number(leaderEpoch || 0);
    const needLeader = !this.hasActiveLeader;
    const higherEpoch = incomingEpoch > this.leaderEpoch;
    const sameEpochNeedLeader =
      incomingEpoch === this.leaderEpoch && needLeader && leaderId !== this.leaderId;

    if (!higherEpoch && !sameEpochNeedLeader) return false;

    const prevLeader = this.leaderId;
    this.leaderId = leaderId;
    this.leaderEpoch = Math.max(this.leaderEpoch, incomingEpoch);
    this.isSearchingRoom = false;
    this._lastAppliedTransportKey = '';
    this._lastAppliedHeartbeatKey = '';

    if (this.isLeader) {
      this._stopNtpLoop();
      this._closeAllRtc();
      this.clockOffsetMs = 0;
      this.hasClockSync = true;
      this.bestRttMs = 0;
      this.clockJitterMs = 0;
      this._publishRetainedRoomState();
      this._startLeaderHeartbeat();
    } else {
      this._stopLeaderHeartbeat();
      if (prevLeader !== this.leaderId || !this.hasClockSync) {
        this._closeAllRtc();
        this._resetNtp();
        this._startNtpSync();
        this._initiateRtcToLeader(this.leaderId);
      }
    }
    return true;
  }

  _handleSyncMessage(msg, peerId, viaP2p = false) {
    if (msg.t === 'kick') {
      const fromCurrentLeader =
        peerId && peerId === this.leaderId && (!msg.leaderId || msg.leaderId === this.leaderId);
      if (!fromCurrentLeader) return;
      if (msg.targetPeerId === this.selfId) {
        const byName = String(msg.fromName || this.peers.get(peerId)?.name || 'Band Leader').slice(0, 20);
        this.leaveRoom(false);
        this.onKicked({ byName });
        return;
      }
      if (msg.targetPeerId && msg.targetPeerId !== this.selfId) {
        this._closeRtcPeer(msg.targetPeerId);
        if (this.peers.delete(msg.targetPeerId)) {
          this._emitStatus();
        }
      }
      return;
    }

    const blockedUntil = this._blockedPeerUntil.get(peerId) || 0;
    if (blockedUntil > Date.now()) {
      return;
    }

    if (msg.t === 'leave') {
      this._closeRtcPeer(peerId);
      if (this.peers.delete(peerId)) {
        if (peerId === this.leaderId) {
          this._onLeaderLeft();
        }
        this._emitStatus();
      }
      return;
    }

    if (!this.peers.has(peerId)) {
      const name = String(msg.name || 'Bandmate').slice(0, 20);
      const ts = msg.tweetSync ? normalizeTweetSyncStatus(msg.tweetSync) : null;
      if (ts) this._recordRoomDelay(name, ts);
      this.peers.set(peerId, {
        id: peerId,
        name,
        lastSeenWall: Date.now(),
        tweetSync: ts || this.roomDelays.get(normalizeRoomDelayKey(name)) || null,
      });
    } else {
      const existing = this.peers.get(peerId);
      existing.lastSeenWall = Date.now();
      if (msg.name) existing.name = String(msg.name).slice(0, 20);
      if (msg.tweetSync) {
        const ts = normalizeTweetSyncStatus(msg.tweetSync);
        this._recordRoomDelay(existing.name, ts);
        if (!existing.tweetSync || ts.ts >= (existing.tweetSync.ts || 0)) {
          existing.tweetSync = ts;
        }
      }
    }

    switch (msg.t) {
      case 'hello': {
        const adopted = this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (this.isLeader) {
          this._sendWelcomeTo(peerId);
        } else if (adopted) {
          this._sendSinglePing();
        }
        this._emitStatus();
        break;
      }

      case 'welcome': {
        this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (!this.isLeader && peerId === this.leaderId) {
          this.isSearchingRoom = false;
          if (!this.rtcPeers.has(this.leaderId)) {
            this._initiateRtcToLeader(this.leaderId);
          }
          if (msg.delays) this._applyRoomDelays(msg.delays);
          if (msg.state) this.onRemoteState(msg.state);
          if (msg.transport) {
            this._applyRemoteTransport(msg.transport, msg.state, true);
          }
          if (msg.setlist && Array.isArray(msg.setlist.songs) && msg.setlist.songs.length > 0) {
            const fromName = this.peers.get(peerId)?.name || 'Band Leader';
            this.onRemoteSetlist({ setlist: msg.setlist, fromName, viaWelcome: true });
          }
        }
        this._emitStatus();
        break;
      }

      case 'leader': {
        const incomingEpoch = Number(msg.leaderEpoch || 0);
        if (!msg.leaderId || incomingEpoch < this.leaderEpoch) return;
        if (incomingEpoch === this.leaderEpoch && msg.leaderId === this.leaderId) return;
        this.leaderId = msg.leaderId;
        this.leaderEpoch = incomingEpoch;
        this.isSearchingRoom = false;
        this.activeTransport = null;
        this._lastAppliedTransportKey = '';
        this._lastAppliedHeartbeatKey = '';
        this._closeAllRtc();
        if (this.isLeader) {
          this._stopNtpLoop();
          this.clockOffsetMs = 0;
          this.hasClockSync = true;
          this.bestRttMs = 0;
          this.clockJitterMs = 0;
          this._publishRetainedRoomState();
          this._startLeaderHeartbeat();
        } else {
          this._stopLeaderHeartbeat();
          this._resetNtp();
          this._startNtpSync();
          this._initiateRtcToLeader(this.leaderId);
        }
        this._emitStatus();
        break;
      }

      case 'rtc-offer': {
        this._handleRtcOffer(peerId, msg);
        break;
      }

      case 'rtc-answer': {
        this._handleRtcAnswer(peerId, msg);
        break;
      }

      case 'rtc-ice': {
        this._handleRtcIce(peerId, msg);
        break;
      }

      case 'ping': {
        const t1 = performance.now();
        if (typeof msg.t0 !== 'number') return;
        const t2 = performance.now();
        this._publishDirect(
          peerId,
          { t: 'pong', t0: msg.t0, t1, t2, mode: viaP2p ? 'p2p' : 'relay' },
          true
        );
        break;
      }

      case 'pong': {
        if (peerId !== this.leaderId) return;
        const t3 = performance.now();
        const { t0, t1, t2 } = msg;
        if (typeof t0 !== 'number' || typeof t1 !== 'number' || typeof t2 !== 'number') {
          return;
        }
        // Once P2P direct clock channel is open, ignore stale/slower MQTT relay pongs
        if (this.isP2pActive && !viaP2p && msg.mode !== 'p2p') {
          return;
        }
        const rtt = Math.max(0, t3 - t0 - (t2 - t1));
        const offset = (t1 - t0 + (t2 - t3)) / 2;
        const now = performance.now();

        this.ntpSamples.push({ rtt, offset, ts: now });
        // Sliding 30s window keeps estimates responsive to crystal drift while retaining >= 6 samples
        if (this.ntpSamples.length > 6) {
          const fresh = this.ntpSamples.filter((s) => now - s.ts <= 30000);
          if (fresh.length >= 6) {
            this.ntpSamples = fresh;
          }
        }
        // Keep max 24 samples by evicting the highest-RTT outlier (including oldest index 0)
        if (this.ntpSamples.length > 24) {
          let worstIdx = 0;
          for (let i = 1; i < this.ntpSamples.length; i++) {
            if (this.ntpSamples[i].rtt > this.ntpSamples[worstIdx].rtt) {
              worstIdx = i;
            }
          }
          this.ntpSamples.splice(worstIdx, 1);
        }

        // Wait for a second sample if the very first sample is a high-latency spike
        if (this.ntpSamples.length < 2 && rtt > 180 && !this.activeTransport?.isPlaying) {
          return;
        }

        const sorted = [...this.ntpSamples].sort((a, b) => a.rtt - b.rtt);
        const minRtt = sorted[0].rtt;
        const tolerance = this.isP2pActive ? 6 : 22;
        const clean = sorted.filter((s) => s.rtt <= minRtt + tolerance).slice(0, 8);
        const cleanByTime = [...clean].sort((a, b) => a.ts - b.ts);

        let baseOffset;
        let baseTs = now;
        let skewRate = 0;
        const spanMs =
          cleanByTime.length >= 2
            ? cleanByTime[cleanByTime.length - 1].ts - cleanByTime[0].ts
            : 0;

        if (cleanByTime.length >= 4 && spanMs >= 6000) {
          // Linear regression anchored at latest sample ts to track crystal skew (+/-500ppm clamp)
          baseTs = cleanByTime[cleanByTime.length - 1].ts;
          let sumX = 0;
          let sumY = 0;
          for (const s of cleanByTime) {
            sumX += s.ts - baseTs;
            sumY += s.offset;
          }
          const meanX = sumX / cleanByTime.length;
          const meanY = sumY / cleanByTime.length;
          let num = 0;
          let den = 0;
          for (const s of cleanByTime) {
            const dx = s.ts - baseTs - meanX;
            num += dx * (s.offset - meanY);
            den += dx * dx;
          }
          const rawSlope = den > 0 ? num / den : 0;
          skewRate = Math.max(-0.0005, Math.min(0.0005, rawSlope));
          baseOffset = meanY - skewRate * meanX;
        } else {
          // Short burst: RTT + recency weighted average
          let weightedSum = 0;
          let totalW = 0;
          for (let i = 0; i < cleanByTime.length; i++) {
            const s = cleanByTime[i];
            const recency = cleanByTime.length > 1 ? i / (cleanByTime.length - 1) : 1;
            const w = (0.5 + 0.5 * recency) / (1 + Math.max(0, s.rtt - minRtt));
            weightedSum += s.offset * w;
            totalW += w;
          }
          baseOffset = totalW > 0 ? weightedSum / totalW : cleanByTime[0].offset;
        }

        const effectiveOffset = baseOffset + skewRate * (now - baseTs);
        const spread =
          clean.length > 1
            ? Math.round((clean[clean.length - 1].rtt - clean[0].rtt) / 2)
            : Math.max(1, Math.round(minRtt * 0.1));

        const wasClockSynced = this.hasClockSync;
        this.clockOffsetBaseMs = baseOffset;
        this.clockOffsetBasePerfMs = baseTs;
        this.clockSkewRate = skewRate;
        this.clockOffsetMs = effectiveOffset;
        this.hasClockSync = true;
        this.bestRttMs = Math.round(minRtt / 2);
        this.clockJitterMs = spread;

        const offsetShift =
          this._lastSyncedOffsetMs === null
            ? Infinity
            : Math.abs(this.clockOffsetMs - this._lastSyncedOffsetMs);
        if (!this.isLeader && this.activeTransport?.isPlaying && (!wasClockSynced || offsetShift > 10)) {
          this._lastSyncedOffsetMs = this.clockOffsetMs;
          this._emitPhaseSync(null);
        }
        this._emitStatus();
        break;
      }

      case 'transport': {
        this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (peerId !== this.leaderId || this.isLeader) return;
        const key = `${msg.leaderEpoch || 0}:${msg.transport?.id ?? 'x'}`;
        if (key === this._lastAppliedTransportKey) return;
        this._lastAppliedTransportKey = key;
        if (msg.state) this.onRemoteState(msg.state);
        if (msg.transport) {
          this._applyRemoteTransport(msg.transport, msg.state, false);
        }
        this._emitStatus();
        break;
      }

      case 'state': {
        this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (peerId !== this.leaderId || this.isLeader) return;
        if (msg.state) this.onRemoteState(msg.state);
        if (msg.transport) {
          this._applyRemoteTransport(msg.transport, msg.state, false);
        }
        break;
      }

      case 'heartbeat': {
        const adopted = this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (peerId !== this.leaderId || this.isLeader) return;
        if (typeof msg.seq === 'number') {
          const hbKey = `${msg.leaderEpoch || 0}:${msg.seq}`;
          if (hbKey === this._lastAppliedHeartbeatKey) return;
          this._lastAppliedHeartbeatKey = hbKey;
        }
        if (msg.state) this.onRemoteState(msg.state);
        if (msg.transport) {
          this._applyRemoteTransport(msg.transport, msg.state, true);
        }
        if (adopted) this._emitStatus();
        break;
      }

      case 'setlist': {
        if (!msg.setlist) return;
        const fromName = this.peers.get(peerId)?.name || 'Band Leader';
        this.onRemoteSetlist({ setlist: msg.setlist, fromName });
        break;
      }

      case 'cal-chirps': {
        if (!this.isLeader || !Array.isArray(msg.masterTimes)) return;
        this.onCalibrationRequest({ masterTimes: msg.masterTimes, fromPeerId: peerId });
        break;
      }

      case 'bt-cal-chirps': {
        if (this.isLeader || peerId !== this.leaderId || !Array.isArray(msg.masterTimes)) return;
        const sentMasterMs = typeof msg.sentMasterMs === 'number' ? msg.sentMasterMs : null;
        const now = performance.now();
        const effectiveOffset = this.getEffectiveClockOffsetMs(now);
        // Convert to raw local perf time WITHOUT latencyOffsetMs so Leader measures true BT delay
        const localPerfTimes = msg.masterTimes
          .filter((t) => typeof t === 'number')
          .map((masterMs) => {
            if (this.hasClockSync) {
              return masterMs - effectiveOffset;
            }
            const rel = sentMasterMs !== null ? masterMs - sentMasterMs : 600;
            return now + rel - 90;
          });
        if (localPerfTimes.length > 0) {
          const fromName = this.peers.get(peerId)?.name || 'Band Leader';
          const mode = msg.mode === 'speaker' ? 'speaker' : 'bt';
          this.onBtCalChirps({ localPerfTimes, fromName, mode });
        }
        break;
      }

      case 'bt-cal-result': {
        if (this.isLeader || peerId !== this.leaderId || typeof msg.offsetMs !== 'number') return;
        const fromName = this.peers.get(peerId)?.name || 'Band Leader';
        const mode = msg.mode === 'speaker' ? 'speaker' : 'bt';
        this.onBtCalResult({
          offsetMs: clampOffset(msg.offsetMs),
          matchedCount: Number(msg.matchedCount || 0),
          spreadMs: Number(msg.spreadMs || 0),
          fromName,
          mode,
        });
        break;
      }

      case 'bt-cal-error': {
        if (!this.isLeader) return;
        const fromName = this.peers.get(peerId)?.name || 'Bandmate';
        this.onBtCalError({ reason: String(msg.reason || ''), fromPeerId: peerId, fromName });
        break;
      }

      case 'leader-bt-cal-req': {
        if (this.isLeader || peerId !== this.leaderId) return;
        const fromName = this.peers.get(peerId)?.name || 'Band Leader';
        const targetName = sanitizeProfileName(msg.targetName, '');
        this.onLeaderBtCalReq({ fromPeerId: peerId, fromName, targetName });
        break;
      }

      case 'leader-bt-cal-cancel': {
        if (this.isLeader || peerId !== this.leaderId) return;
        const fromName = this.peers.get(peerId)?.name || 'Band Leader';
        this.onLeaderBtCalCancel({ fromPeerId: peerId, fromName });
        break;
      }

      case 'leader-bt-cal-chirps': {
        if (!this.isLeader || !Array.isArray(msg.masterTimes)) return;
        const localPerfTimes = msg.masterTimes.filter((t) => typeof t === 'number');
        if (localPerfTimes.length > 0) {
          const fromName = this.peers.get(peerId)?.name || 'Bandmate';
          this.onLeaderBtCalChirps({ localPerfTimes, fromPeerId: peerId, fromName });
        }
        break;
      }

      case 'leader-bt-cal-result': {
        if (!this.isLeader || typeof msg.offsetMs !== 'number') return;
        const fromName = this.peers.get(peerId)?.name || 'Bandmate';
        this.onLeaderBtCalResult({
          offsetMs: clampOffset(msg.offsetMs),
          matchedCount: Number(msg.matchedCount || 0),
          spreadMs: Number(msg.spreadMs || 0),
          fromPeerId: peerId,
          fromName,
        });
        break;
      }

      case 'leader-bt-cal-error': {
        if (!this.isLeader) return;
        const fromName = this.peers.get(peerId)?.name || 'Bandmate';
        this.onLeaderBtCalError({
          reason: String(msg.reason || ''),
          fromPeerId: peerId,
          fromName,
        });
        break;
      }

      case 'sync-check': {
        if (this.isLeader || peerId !== this.leaderId || !Array.isArray(msg.masterTimes)) return;
        const sentMasterMs = typeof msg.sentMasterMs === 'number' ? msg.sentMasterMs : null;
        const now = performance.now();
        const effectiveOffset = this.getEffectiveClockOffsetMs(now);
        const localPerfTimes = msg.masterTimes
          .filter((t) => typeof t === 'number')
          .map((masterMs) => {
            if (this.hasClockSync) {
              return masterMs - effectiveOffset + this.latencyOffsetMs;
            }
            const rel = sentMasterMs !== null ? masterMs - sentMasterMs : 600;
            return now + rel - 90 + this.latencyOffsetMs;
          });
        if (localPerfTimes.length > 0) {
          this.onSyncCheck({
            localPerfTimes,
            calibrated: this.hasClockSync,
            loop: Boolean(msg.loop),
          });
        }
        break;
      }

      case 'sync-check-stop': {
        if (this.isLeader || peerId !== this.leaderId) return;
        this.onSyncCheckStop();
        break;
      }

      case 'ramp': {
        this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (peerId !== this.leaderId || this.isLeader || !msg.ramp) return;
        const startMasterMs = Number(msg.ramp.startMasterMs);
        const now = performance.now();
        const effectiveOffset = this.getEffectiveClockOffsetMs(now);
        const localPerfStart = this.hasClockSync
          ? startMasterMs - effectiveOffset + this.latencyOffsetMs
          : now + (startMasterMs - (msg.ramp.sentMasterMs || now)) - 90 + this.latencyOffsetMs;
        this.onRemoteRamp({
          localPerfStart,
          startAbsBeat: Number(msg.ramp.startAbsBeat || 0),
          startBpm: Number(msg.ramp.startBpm),
          targetBpm: Number(msg.ramp.targetBpm),
          totalBeats: Number(msg.ramp.totalBeats || 4),
          state: msg.state || null,
        });
        break;
      }

      case 'live-cue': {
        this._maybeAdoptLeader(msg.leaderId, msg.leaderEpoch);
        if (peerId !== this.leaderId || this.isLeader || !msg.cue) return;
        const cue = msg.cue;
        const now = performance.now();
        const effectiveOffset = this.getEffectiveClockOffsetMs(now);
        const masterMs = Number(cue.masterMs || 0);
        const localPerfMs = masterMs
          ? this.hasClockSync
            ? masterMs - effectiveOffset + this.latencyOffsetMs
            : now + (masterMs - (cue.sentMasterMs || now)) - 60 + this.latencyOffsetMs
          : now + 20;
        this.onRemoteLiveCue({
          kind: cue.kind || 'clip',
          clipKey: cue.clipKey || '',
          localPerfMs,
          targetAbsBeat: Number.isFinite(Number(cue.targetAbsBeat)) ? Number(cue.targetAbsBeat) : null,
          totalBeats: Number(cue.totalBeats || 4),
          easterEgg: Boolean(cue.easterEgg),
        });
        break;
      }

      case 'tweet-status': {
        const peer = this.peers.get(peerId);
        if (peer && msg.tweetSync) {
          const ts = normalizeTweetSyncStatus(msg.tweetSync);
          this._recordRoomDelay(peer.name, ts);
          if (!peer.tweetSync || ts.ts >= (peer.tweetSync.ts || 0)) {
            peer.tweetSync = ts;
          }
          this._emitStatus();
        }
        break;
      }

      case 'room-delays': {
        if (peerId === this.leaderId && msg.delays) {
          this._applyRoomDelays(msg.delays);
          this._emitStatus();
        }
        break;
      }

      default:
        break;
    }
  }

  _applyRemoteTransport(transport, remoteState, isHeartbeatOrWelcome) {
    if (!transport || typeof transport !== 'object') return;
    const wasPlaying = this.isLeaderPlaying;
    const prevId = this.activeTransport?.id ?? -1;

    if (!transport.isPlaying) {
      this.activeTransport = { ...transport, isPlaying: false };
      if (wasPlaying) {
        this.onRemoteStop();
      }
      return;
    }

    this.activeTransport = { ...transport, isPlaying: true };
    const anchor = this.transportToLocalAnchor(this.activeTransport);
    if (!anchor) return;

    const shouldHardStart =
      !wasPlaying ||
      Boolean(transport.resetPhase && !isHeartbeatOrWelcome && transport.id !== prevId);

    if (shouldHardStart) {
      this._lastSyncedOffsetMs = this.hasClockSync ? this.clockOffsetMs : null;
      this.onRemoteStart({
        localPerfStart: anchor.localPerfMs,
        anchorBeat: anchor.anchorBeat,
        calibrated: anchor.calibrated,
        state: remoteState,
        lateJoin: isHeartbeatOrWelcome,
      });
      if (!this.hasClockSync) {
        this._startNtpSync();
      }
    } else if (transport.id !== prevId || isHeartbeatOrWelcome) {
      this._lastSyncedOffsetMs = this.hasClockSync ? this.clockOffsetMs : null;
      this.onPhaseSync({
        localPerfMs: anchor.localPerfMs,
        anchorBeat: anchor.anchorBeat,
        calibrated: anchor.calibrated,
        state: remoteState,
      });
    }
  }

  _emitPhaseSync(remoteState) {
    if (!this.activeTransport?.isPlaying) return;
    const anchor = this.transportToLocalAnchor(this.activeTransport);
    if (!anchor) return;
    this.onPhaseSync({
      localPerfMs: anchor.localPerfMs,
      anchorBeat: anchor.anchorBeat,
      calibrated: anchor.calibrated,
      state: remoteState,
    });
  }

  getEffectiveClockOffsetMs(atPerfMs = performance.now()) {
    if (!this.hasClockSync) return 0;
    const dt = Math.max(-30000, Math.min(30000, atPerfMs - this.clockOffsetBasePerfMs));
    return this.clockOffsetBaseMs + this.clockSkewRate * dt;
  }

  transportToLocalAnchor(transport) {
    if (!transport || !transport.isPlaying || typeof transport.anchorMasterMs !== 'number') {
      return null;
    }
    const anchorBeat = Number(transport.anchorBeat || 0);
    if (this.hasClockSync) {
      const effectiveOffset = this.getEffectiveClockOffsetMs(performance.now());
      return {
        localPerfMs: transport.anchorMasterMs - effectiveOffset + this.latencyOffsetMs,
        anchorBeat,
        calibrated: true,
      };
    }
    // Pre-NTP fallback: preserve relative lead time so Follower starts promptly
    const relMs =
      typeof transport.sentMasterMs === 'number'
        ? transport.anchorMasterMs - transport.sentMasterMs
        : 0;
    const estimatedOneWayMs = 90;
    return {
      localPerfMs: performance.now() + relMs - estimatedOneWayMs + this.latencyOffsetMs,
      anchorBeat,
      calibrated: false,
    };
  }

  leaveRoom(silent = false) {
    clearTimeout(this._searchTimerId);
    clearTimeout(this._reconnectTimerId);
    this._stopNtpLoop();
    this._stopLeaderHeartbeat();
    this._stopPresenceRefresh();
    this._clearRtcRetry();
    this._closeAllRtc();

    if (this.mqtt && this.mqtt.connected && this.topicPrefix) {
      // Clear retained presence + announce leave cleanly before closing
      this.mqtt.publish(`${this.topicPrefix}/p/${this.selfId}`, '', true);
      if (this.isLeader) {
        this.mqtt.publish(`${this.topicPrefix}/r`, '', true);
      }
      this._publishBroadcast({ t: 'leave' });
    }
    if (this.mqtt) {
      this.mqtt.close(true);
      this.mqtt = null;
    }

    this.roomCode = null;
    this.topicPrefix = null;
    this.brokerLabel = '';
    this.leaderId = null;
    this.leaderEpoch = 0;
    this.isSearchingRoom = false;
    this.peers.clear();
    this.roomDelays.clear();
    this._blockedPeerUntil.clear();
    this._offeredRoomDelayKey = '';
    this.activeTransport = null;
    this._pendingRetainedRoom = null;
    this._resetNtp();
    this.status = 'disconnected';
    this.errorMessage = '';
    if (!silent) this._emitStatus();
  }

  transferLeadership(targetPeerId) {
    if (!this.isLeader || !this.peers.has(targetPeerId)) return;
    this._stopLeaderHeartbeat();
    this._closeAllRtc();
    this.leaderEpoch += 1;
    this.leaderId = targetPeerId;
    this.activeTransport = null;
    this._lastAppliedTransportKey = '';
    this._lastAppliedHeartbeatKey = '';
    this._publishBroadcast({
      t: 'leader',
      leaderId: targetPeerId,
      leaderEpoch: this.leaderEpoch,
    });
    this._resetNtp();
    this._startNtpSync();
    this._initiateRtcToLeader(targetPeerId);
    this._emitStatus();
  }

  kickPeer(targetPeerId) {
    if (!this.isLeader || !targetPeerId || targetPeerId === this.selfId || !this.peers.has(targetPeerId)) {
      return false;
    }
    this._blockedPeerUntil.set(targetPeerId, Date.now() + 10000);
    this._publishBroadcast({
      t: 'kick',
      targetPeerId,
      leaderId: this.selfId,
      fromName: this.displayName,
    });
    if (this.mqtt && this.mqtt.connected && this.topicPrefix) {
      try {
        this.mqtt.publish(`${this.topicPrefix}/p/${targetPeerId}`, '', true);
      } catch {
        // ignore
      }
    }
    this._closeRtcPeer(targetPeerId);
    this.peers.delete(targetPeerId);
    this._emitStatus();
    return true;
  }

  claimLeadership() {
    if (!this.isConnected) return;
    this._closeAllRtc();
    this.leaderEpoch += 1;
    this.leaderId = this.selfId;
    this.isSearchingRoom = false;
    this._lastAppliedTransportKey = '';
    this._lastAppliedHeartbeatKey = '';
    this._stopNtpLoop();
    this._resetNtp();
    this.clockOffsetMs = 0;
    this.hasClockSync = true;
    this.bestRttMs = 0;
    this.clockJitterMs = 0;
    this._publishBroadcast({
      t: 'leader',
      leaderId: this.selfId,
      leaderEpoch: this.leaderEpoch,
    });
    this._publishRetainedRoomState();
    this._startLeaderHeartbeat();
    this.broadcastState(this.getLocalStateSnapshot());
    this._emitStatus();
  }

  // Leader schedules synchronized start 600ms ahead (or 250ms if pure P2P)
  broadcastStart(stateSnapshot, leadTimeMs = 600) {
    const now = performance.now();
    if (!this.isLeader) {
      return now + 35;
    }
    const anchorMasterMs = now + leadTimeMs;
    this.activeTransport = {
      id: ++this.transportSeq,
      isPlaying: true,
      anchorMasterMs,
      anchorBeat: 0,
      sentMasterMs: now,
      resetPhase: true,
    };
    this._publishBroadcast({
      t: 'transport',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      state: stateSnapshot,
      transport: this.activeTransport,
    });
    this._publishRetainedRoomState();
    this._emitStatus();
    return anchorMasterMs + this.latencyOffsetMs;
  }

  broadcastReanchor(stateSnapshot, anchorMasterMs, anchorBeat) {
    if (!this.isLeader) return;
    const now = performance.now();
    this.activeTransport = {
      id: ++this.transportSeq,
      isPlaying: true,
      anchorMasterMs,
      anchorBeat: Math.round(anchorBeat || 0),
      sentMasterMs: now,
    };
    this._publishBroadcast({
      t: 'transport',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      state: stateSnapshot,
      transport: this.activeTransport,
    });
    this._publishRetainedRoomState();
  }

  broadcastStop() {
    if (!this.isLeader) return;
    const now = performance.now();
    this.activeTransport = {
      id: ++this.transportSeq,
      isPlaying: false,
      anchorMasterMs: null,
      anchorBeat: 0,
      sentMasterMs: now,
    };
    this._publishBroadcast({
      t: 'transport',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      state: this.getLocalStateSnapshot(),
      transport: this.activeTransport,
    });
    this._publishRetainedRoomState();
    this._emitStatus();
  }

  broadcastState(stateSnapshot, transportOverride = null) {
    if (!this.isLeader) return;
    this._publishBroadcast({
      t: 'state',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      state: stateSnapshot,
      transport: transportOverride || this._snapshotActiveTransport(),
    });
    this._publishRetainedRoomState();
  }

  pushSetlistToRoom(setlist) {
    if (!this.isConnected) return;
    this._publishBroadcast({ t: 'setlist', setlist });
  }

  sendCalibrationChirps(masterTimes) {
    if (!this.isConnected || this.isLeader || !this.leaderId) return false;
    this._publishDirect(this.leaderId, { t: 'cal-chirps', masterTimes });
    return true;
  }

  sendBtCalibrationChirps(targetPeerId, masterTimes, mode = 'bt') {
    if (!this.isConnected || !this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, {
      t: 'bt-cal-chirps',
      sentMasterMs: performance.now(),
      masterTimes,
      mode: mode === 'speaker' ? 'speaker' : 'bt',
    });
    return true;
  }

  sendBtCalibrationResult(targetPeerId, { offsetMs, matchedCount, spreadMs, mode = 'bt' }) {
    if (!this.isConnected || !this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, {
      t: 'bt-cal-result',
      offsetMs: clampOffset(offsetMs),
      matchedCount,
      spreadMs,
      mode: mode === 'speaker' ? 'speaker' : 'bt',
    });
    return true;
  }

  sendBtCalibrationError(reason = 'audio-suspended') {
    if (!this.isConnected || this.isLeader || !this.leaderId) return false;
    this._publishDirect(this.leaderId, { t: 'bt-cal-error', reason });
    return true;
  }

  sendLeaderBtCalReq(targetPeerId, targetName = '') {
    if (!this.isConnected || !this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, {
      t: 'leader-bt-cal-req',
      sentMasterMs: performance.now(),
      targetName: sanitizeProfileName(targetName, ''),
    });
    return true;
  }

  sendLeaderBtCalCancel(targetPeerId) {
    if (!this.isConnected || !this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, { t: 'leader-bt-cal-cancel' });
    return true;
  }

  sendLeaderBtCalChirps(targetPeerId, masterTimes) {
    if (!this.isConnected || this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, {
      t: 'leader-bt-cal-chirps',
      sentMasterMs: performance.now(),
      masterTimes,
    });
    return true;
  }

  sendLeaderBtCalResult(targetPeerId, { offsetMs, matchedCount, spreadMs }) {
    if (!this.isConnected || this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, {
      t: 'leader-bt-cal-result',
      offsetMs: clampOffset(offsetMs),
      matchedCount,
      spreadMs,
    });
    return true;
  }

  sendLeaderBtCalError(targetPeerId, reason = 'mic-error') {
    if (!this.isConnected || this.isLeader || !targetPeerId) return false;
    this._publishDirect(targetPeerId, { t: 'leader-bt-cal-error', reason });
    return true;
  }

  // Leader triggers a unison test pulse sequence (4-beat check or longer Ear-Match loop)
  broadcastSyncCheck(count = 4, intervalMs = 650, leadMs = 750, loop = false) {
    if (!this.isConnected || !this.isLeader) return null;
    const now = performance.now();
    const startMasterMs = now + leadMs;
    const masterTimes = Array.from({ length: count }, (_, i) => startMasterMs + i * intervalMs);
    this._publishBroadcast({
      t: 'sync-check',
      leaderId: this.leaderId,
      sentMasterMs: now,
      masterTimes,
      loop: Boolean(loop),
    });
    return masterTimes.map((t) => t + this.latencyOffsetMs);
  }

  broadcastSyncCheckStop() {
    if (!this.isConnected || !this.isLeader) return;
    this._publishBroadcast({
      t: 'sync-check-stop',
      leaderId: this.leaderId,
    });
  }

  broadcastRamp(stateSnapshot, { startMasterMs, startAbsBeat, startBpm, targetBpm, totalBeats }) {
    if (!this.isConnected || !this.isLeader) return;
    const now = performance.now();
    this._publishBroadcast({
      t: 'ramp',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      state: stateSnapshot,
      ramp: {
        startMasterMs,
        startAbsBeat: Math.round(startAbsBeat || 0),
        startBpm,
        targetBpm,
        totalBeats,
        sentMasterMs: now,
      },
    });
    this._publishRetainedRoomState();
  }

  broadcastLiveCue({
    kind = 'clip',
    clipKey = '',
    targetMasterMs = null,
    targetAbsBeat = null,
    totalBeats = 4,
    easterEgg = false,
  } = {}) {
    if (!this.isConnected || !this.isLeader) return;
    const now = performance.now();
    this._publishBroadcast({
      t: 'live-cue',
      leaderId: this.leaderId,
      leaderEpoch: this.leaderEpoch,
      cue: {
        kind,
        clipKey,
        masterMs: Number.isFinite(targetMasterMs) ? targetMasterMs : now + (this.isP2pActive ? 90 : 180),
        sentMasterMs: now,
        targetAbsBeat: Number.isFinite(targetAbsBeat) ? Math.round(targetAbsBeat) : null,
        totalBeats,
        easterEgg: Boolean(easterEgg),
      },
    });
  }

  resyncNow() {
    if (!this.isConnected || this.isLeader || !this.leaderId) return;
    if (!this.isP2pActive) {
      this._rtcRetryCount = 0;
      this._clearRtcRetry();
      this._initiateRtcToLeader(this.leaderId);
    }
    this._resetNtp();
    this._startNtpSync(10, 110);
    this._emitStatus();
  }

  _resetNtp() {
    this.ntpSamples = [];
    this.clockOffsetMs = 0;
    this.clockOffsetBaseMs = 0;
    this.clockOffsetBasePerfMs = performance.now();
    this.clockSkewRate = 0;
    this.hasClockSync = false;
    this.bestRttMs = null;
    this.clockJitterMs = null;
    this.lastPhaseErrorMs = null;
    this._lastSyncedOffsetMs = null;
  }

  _stopNtpLoop() {
    this.ntpBurstTimers.forEach((id) => clearTimeout(id));
    this.ntpBurstTimers = [];
    if (this.ntpIntervalId !== null) {
      clearInterval(this.ntpIntervalId);
      this.ntpIntervalId = null;
    }
  }

  _sendSinglePing() {
    if (!this.isConnected || this.isLeader || !this.leaderId) return;
    this._publishDirect(this.leaderId, { t: 'ping', t0: performance.now() }, true);
  }

  _startNtpSync(burstCount = 10, burstStepMs = 130) {
    this._stopNtpLoop();
    for (let i = 0; i < burstCount; i++) {
      const id = setTimeout(() => this._sendSinglePing(), i * burstStepMs);
      this.ntpBurstTimers.push(id);
    }
    // Ongoing drift compensation every 2.5s
    this.ntpIntervalId = setInterval(() => this._sendSinglePing(), 2500);
  }

  _stopLeaderHeartbeat() {
    if (this.heartbeatIntervalId !== null) {
      clearInterval(this.heartbeatIntervalId);
      this.heartbeatIntervalId = null;
    }
  }

  _startLeaderHeartbeat() {
    this._stopLeaderHeartbeat();
    this.heartbeatIntervalId = setInterval(() => {
      if (!this.isLeader || !this.isConnected || this.peers.size === 0) return;
      this._publishBroadcast({
        t: 'heartbeat',
        seq: ++this._msgSeq,
        leaderId: this.leaderId,
        leaderEpoch: this.leaderEpoch,
        state: this.getLocalStateSnapshot(),
        transport: this._snapshotActiveTransport(),
      });
    }, 2200);
  }

  // ==========================================================================
  // WebRTC P2P Direct Link Upgrade (Signaled via Existing MQTT Channel)
  // ==========================================================================
  _bindRtcChannel(peerId, channel, kind) {
    const entry = this.rtcPeers.get(peerId);
    if (!entry) return;
    if (kind === 'clock') entry.clockChannel = channel;
    else entry.ctrlChannel = channel;

    channel.onopen = () => {
      if (!this.isLeader && peerId === this.leaderId) {
        this._rtcRetryCount = 0;
        this._clearRtcRetry();
        // Reset noisy cloud-relay samples once per WebRTC connection (avoid double-reset when both ctrl & clock open)
        if (!entry.ntpResetDone) {
          entry.ntpResetDone = true;
          this._resetNtp();
          this._startNtpSync(12, 95);
        }
      }
      this._emitStatus();
    };

    channel.onclose = () => {
      this._emitStatus();
    };

    channel.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const msg = JSON.parse(ev.data);
        if (!msg || msg.from === this.selfId) return;
        this._handleSyncMessage(msg, msg.from || peerId, true);
      } catch {
        // ignore malformed P2P packet
      }
    };
  }

  _clearRtcRetry() {
    if (this._rtcRetryTimerId !== null) {
      clearTimeout(this._rtcRetryTimerId);
      this._rtcRetryTimerId = null;
    }
  }

  _scheduleRtcRetry(leaderId) {
    if (this.isLeader || !this.isConnected || this.leaderId !== leaderId) return;
    if (this._rtcRetryCount >= 3 || this._rtcRetryTimerId !== null) return;
    const delayMs = Math.min(20000, 3000 * Math.pow(2, this._rtcRetryCount));
    this._rtcRetryCount += 1;
    this._rtcRetryTimerId = setTimeout(() => {
      this._rtcRetryTimerId = null;
      if (!this.isLeader && this.isConnected && this.leaderId === leaderId && !this.isP2pActive) {
        this._initiateRtcToLeader(leaderId);
      }
    }, delayMs);
  }

  _closeRtcPeer(peerId) {
    const entry = this.rtcPeers.get(peerId);
    if (!entry) return;
    try {
      entry.clockChannel?.close();
      entry.ctrlChannel?.close();
      entry.pc?.close();
    } catch {
      // ignore
    }
    this.rtcPeers.delete(peerId);
  }

  _closeAllRtc() {
    this._clearRtcRetry();
    for (const peerId of Array.from(this.rtcPeers.keys())) {
      this._closeRtcPeer(peerId);
    }
  }

  async _initiateRtcToLeader(leaderId) {
    if (
      !leaderId ||
      this.isLeader ||
      !this.isConnected ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      return;
    }
    this._closeRtcPeer(leaderId);

    const connId = generatePeerId().slice(0, 6);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = {
      pc,
      ctrlChannel: null,
      clockChannel: null,
      connId,
      pendingIce: [],
      ntpResetDone: false,
    };
    this.rtcPeers.set(leaderId, entry);

    const ctrl = pc.createDataChannel('ctrl', { ordered: true });
    const clock = pc.createDataChannel('clock', { ordered: false, maxRetransmits: 0 });
    this._bindRtcChannel(leaderId, ctrl, 'ctrl');
    this._bindRtcChannel(leaderId, clock, 'clock');

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.rtcPeers.get(leaderId)?.connId === connId) {
        this._publishDirectViaMqtt(leaderId, {
          t: 'rtc-ice',
          connId,
          candidate: ev.candidate,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.rtcPeers.get(leaderId)?.connId !== connId) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this._closeRtcPeer(leaderId);
        this._emitStatus();
        this._scheduleRtcRetry(leaderId);
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (this.rtcPeers.get(leaderId)?.connId !== connId) return;
      this._publishDirectViaMqtt(leaderId, {
        t: 'rtc-offer',
        connId,
        sdp: pc.localDescription,
      });
    } catch {
      this._closeRtcPeer(leaderId);
      this._scheduleRtcRetry(leaderId);
    }
  }

  async _handleRtcOffer(peerId, msg) {
    if (!this.isLeader || typeof RTCPeerConnection === 'undefined' || !msg.sdp) return;
    this._closeRtcPeer(peerId);

    const connId = msg.connId || generatePeerId().slice(0, 6);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const entry = {
      pc,
      ctrlChannel: null,
      clockChannel: null,
      connId,
      pendingIce: [],
      ntpResetDone: false,
    };
    this.rtcPeers.set(peerId, entry);

    pc.ondatachannel = (ev) => {
      const ch = ev.channel;
      this._bindRtcChannel(peerId, ch, ch.label === 'clock' ? 'clock' : 'ctrl');
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.rtcPeers.get(peerId)?.connId === connId) {
        this._publishDirectViaMqtt(peerId, {
          t: 'rtc-ice',
          connId,
          candidate: ev.candidate,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.rtcPeers.get(peerId)?.connId !== connId) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this._closeRtcPeer(peerId);
        this._emitStatus();
      }
    };

    try {
      await pc.setRemoteDescription(msg.sdp);
      for (const cand of entry.pendingIce) {
        await pc.addIceCandidate(cand).catch(() => {});
      }
      entry.pendingIce = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.rtcPeers.get(peerId)?.connId !== connId) return;
      this._publishDirectViaMqtt(peerId, {
        t: 'rtc-answer',
        connId,
        sdp: pc.localDescription,
      });
    } catch {
      this._closeRtcPeer(peerId);
    }
  }

  async _handleRtcAnswer(peerId, msg) {
    const entry = this.rtcPeers.get(peerId);
    if (!entry || entry.connId !== msg.connId || !msg.sdp) return;
    try {
      await entry.pc.setRemoteDescription(msg.sdp);
      for (const cand of entry.pendingIce) {
        await entry.pc.addIceCandidate(cand).catch(() => {});
      }
      entry.pendingIce = [];
    } catch {
      this._closeRtcPeer(peerId);
    }
  }

  async _handleRtcIce(peerId, msg) {
    const entry = this.rtcPeers.get(peerId);
    if (!entry || (msg.connId && entry.connId !== msg.connId) || !msg.candidate) return;
    if (entry.pc.remoteDescription) {
      await entry.pc.addIceCandidate(msg.candidate).catch(() => {});
    } else {
      entry.pendingIce.push(msg.candidate);
    }
  }

  _publishDirectViaMqtt(targetPeerId, msg) {
    if (!this.mqtt || !this.mqtt.connected || !this.topicPrefix || !targetPeerId) return;
    const envelope = { ...msg, from: this.selfId };
    this.mqtt.publish(`${this.topicPrefix}/d/${targetPeerId}`, JSON.stringify(envelope), false);
  }

  _stopPresenceRefresh() {
    if (this._presenceIntervalId !== null) {
      clearInterval(this._presenceIntervalId);
      this._presenceIntervalId = null;
    }
  }

  _startPresenceRefresh() {
    this._stopPresenceRefresh();
    this._presenceIntervalId = setInterval(() => {
      if (!this.isConnected) return;
      this._publishPresence();
      if (this.isLeader) this._publishRetainedRoomState();
    }, 45000);
  }
}
