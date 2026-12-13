// Minimal, zero-dependency QR Code SVG generator (ISO/IEC 18004, Byte Mode, Versions 1-6, ECC Level M)
// Supports URLs up to 106 UTF-8 bytes — plenty for Band Sync room invite links.

const ECC_M_SPEC = [
  null,
  // [version, size, dataCodewords, ecCodewordsPerBlock, numBlocks, alignCoords]
  { ver: 1, size: 21, dataCW: 16, ecCW: 10, blocks: 1, align: [] },
  { ver: 2, size: 25, dataCW: 28, ecCW: 16, blocks: 1, align: [6, 18] },
  { ver: 3, size: 29, dataCW: 44, ecCW: 26, blocks: 1, align: [6, 22] },
  { ver: 4, size: 33, dataCW: 64, ecCW: 18, blocks: 2, align: [6, 26] },
  { ver: 5, size: 37, dataCW: 86, ecCW: 24, blocks: 2, align: [6, 30] },
  { ver: 6, size: 41, dataCW: 108, ecCW: 16, blocks: 4, align: [6, 34] },
];

// GF(256) tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) {
      rem[j] = rem[j + 1];
    }
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function encodeDataCodewords(utf8Bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte (0100) + 8-bit character count (versions 1..9)
  pushBits(0b0100, 4);
  pushBits(utf8Bytes.length, 8);
  for (const b of utf8Bytes) {
    pushBits(b, 8);
  }

  const maxBits = spec.dataCW * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    bytes.push(byte);
  }

  const pad = [0xec, 0x11];
  let pIdx = 0;
  while (bytes.length < spec.dataCW) {
    bytes.push(pad[pIdx]);
    pIdx ^= 1;
  }

  // Split into equal blocks (for versions 1-6 ECC-M, all blocks are equal length)
  const blockDataLen = spec.dataCW / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = bytes.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEcc(slice, spec.ecCW));
  }

  const out = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecCW; i++) {
    for (let b = 0; b < spec.blocks; b++) out.push(ecBlocks[b][i]);
  }
  return out;
}

function createMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size)); // 0=unset, 1=light, 2=dark
}

function setModule(grid, isFunc, r, c, dark) {
  if (r < 0 || c < 0 || r >= grid.length || c >= grid.length) return;
  grid[r][c] = dark ? 2 : 1;
  isFunc[r][c] = 1;
}

function drawFinder(grid, isFunc, r0, c0) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || c < 0 || r >= grid.length || c >= grid.length) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setModule(grid, isFunc, r, c, inOuter && (onBorder || inInner));
    }
  }
}

function drawAlignment(grid, isFunc, cr, cc) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setModule(grid, isFunc, cr + dr, cc + dc, dist !== 1);
    }
  }
}

function drawFormatBits(grid, isFunc, mask) {
  // ECC Level M = 00 -> 5-bit data = (0b00 << 3) | mask
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;
  const n = grid.length;

  const bitAt = (i) => Boolean((bits >>> i) & 1);

  for (let i = 0; i <= 5; i++) setModule(grid, isFunc, i, 8, bitAt(i));
  setModule(grid, isFunc, 7, 8, bitAt(6));
  setModule(grid, isFunc, 8, 8, bitAt(7));
  setModule(grid, isFunc, 8, 7, bitAt(8));
  for (let i = 9; i < 15; i++) setModule(grid, isFunc, 8, 14 - i, bitAt(i));

  for (let i = 0; i < 8; i++) setModule(grid, isFunc, 8, n - 1 - i, bitAt(i));
  for (let i = 8; i < 15; i++) setModule(grid, isFunc, n - 15 + i, 8, bitAt(i));
  setModule(grid, isFunc, n - 8, 8, true); // Dark module
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scorePenalty(grid) {
  const n = grid.length;
  let penalty = 0;

  // Rule 1: runs of 5+ same-color modules
  for (let r = 0; r < n; r++) {
    let runColor = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark ratio balance
  let darkCount = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (grid[r][c] === 2) darkCount += 1;
    }
  }
  const pct = (darkCount * 100) / (n * n);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return penalty;
}

export function generateQrMatrix(text) {
  const utf8 = new TextEncoder().encode(String(text || ''));
  // Byte mode overhead is 4 + 8 = 12 bits -> 2 bytes minimum
  const neededCW = utf8.length + 2;
  let spec = null;
  for (let v = 1; v < ECC_M_SPEC.length; v++) {
    if (ECC_M_SPEC[v].dataCW >= neededCW) {
      spec = ECC_M_SPEC[v];
      break;
    }
  }
  if (!spec) {
    throw new Error('QR payload too long');
  }

  const codewords = encodeDataCodewords(utf8, spec);
  const n = spec.size;

  const baseGrid = createMatrix(n);
  const isFunc = createMatrix(n);

  drawFinder(baseGrid, isFunc, 0, 0);
  drawFinder(baseGrid, isFunc, 0, n - 7);
  drawFinder(baseGrid, isFunc, n - 7, 0);

  for (let i = 8; i < n - 8; i++) {
    setModule(baseGrid, isFunc, 6, i, i % 2 === 0);
    setModule(baseGrid, isFunc, i, 6, i % 2 === 0);
  }

  for (const r of spec.align) {
    for (const c of spec.align) {
      const overlapsFinder =
        (r === 6 && c === 6) ||
        (r === 6 && c === n - 7) ||
        (r === n - 7 && c === 6);
      if (!overlapsFinder) drawAlignment(baseGrid, isFunc, r, c);
    }
  }

  // Reserve format info area
  drawFormatBits(baseGrid, isFunc, 0);

  // Place data bits in zigzag columns
  let bitIdx = 0;
  let upward = true;
  const totalBits = codewords.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3];
          dark = Boolean((byte >>> (7 - (bitIdx & 7))) & 1);
          bitIdx += 1;
        }
        baseGrid[r][c] = dark ? 2 : 1;
      }
    }
    upward = !upward;
  }

  // Pick best mask pattern
  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseGrid.map((row) => Int8Array.from(row));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) {
          candidate[r][c] = candidate[r][c] === 2 ? 1 : 2;
        }
      }
    }
    const funcCopy = isFunc.map((row) => Int8Array.from(row));
    drawFormatBits(candidate, funcCopy, mask);
    const score = scorePenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestGrid = candidate;
    }
  }

  return bestGrid;
}

export function renderQrSvg(text, quietZone = 3) {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const total = n + quietZone * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c] === 2) {
        d += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Room Invite QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${d}" fill="#0d0e12"/></svg>`;
}
