// Browser audio-output device detection and Bluetooth profile naming helpers.

const BLUETOOTH_KEYWORD_RE =
  /\b(bluetooth|a2dp|hfp|hands-free|tws|true\s*wireless|bt|airpods|earbuds|buds|headset|wireless|anc|beats|linkbuds|bose|soundcore|shokz|jabra|edifier)\b/i;

export const BT_QUICK_NAME_PRESETS = [
  'AirPods Pro',
  'AirPods',
  'Bluetooth Earbuds',
  'BT Monitor',
];

/**
 * Strip OS default route prefixes (e.g. "Default - ", "預設 - ") from an audio device label.
 * @param {string} rawLabel
 * @returns {string}
 */
export function cleanAudioOutputLabel(rawLabel) {
  return String(rawLabel || '')
    .replace(/^(Default|Communications|預設)\s*-\s*/i, '')
    .trim();
}

/**
 * Heuristic check for whether a browser audio output label represents Bluetooth hardware.
 * @param {string} label
 * @returns {boolean}
 */
export function isLikelyBluetoothLabel(label) {
  const clean = String(label || '').trim();
  return Boolean(clean && BLUETOOTH_KEYWORD_RE.test(clean));
}

/**
 * Query browser `audiooutput` devices and return normalized default label and sink IDs.
 * @returns {Promise<{supported: boolean, label: string, sinkId: string, speakerSinkId: string}>}
 */
export async function detectAudioOutputSnapshot() {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return { supported: false, label: '', sinkId: '', speakerSinkId: '' };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.label && d.label.trim());
    const defaultOut = outputs.find((d) => d.deviceId === 'default') || outputs[0];
    const nextLabel = defaultOut ? cleanAudioOutputLabel(defaultOut.label) : '';
    const matchedPhysical = nextLabel
      ? outputs.find(
          (d) =>
            d.deviceId &&
            d.deviceId !== 'default' &&
            d.deviceId !== 'communications' &&
            cleanAudioOutputLabel(d.label).toLowerCase() === nextLabel.toLowerCase()
        )
      : null;
    const sinkId = matchedPhysical?.deviceId || defaultOut?.deviceId || '';
    const speakerDevice = outputs.find(
      (d) =>
        d.deviceId &&
        d.deviceId !== 'default' &&
        d.deviceId !== 'communications' &&
        !isLikelyBluetoothLabel(cleanAudioOutputLabel(d.label))
    );

    return {
      supported: true,
      label: nextLabel,
      sinkId,
      speakerSinkId: speakerDevice?.deviceId || '',
    };
  } catch {
    return { supported: true, label: '', sinkId: '', speakerSinkId: '' };
  }
}
