// Zero-Dependency ISO/IEC 18004 QR Code SVG Generator (Byte Mode, Level L, Versions 1-4)
// Encodes up to 78 UTF-8 bytes — ideal for LAN URLs like http://192.168.1.7:4173/

const VERSIONS = [
  null,
  { size: 21, dataCw: 19, eccCw: 7,  align: [] },
  { size: 25, dataCw: 34, eccCw: 10, align: [6, 18] },
  { size: 29, dataCw: 55, eccCw: 15, align: [6, 22] },
  { size: 33, dataCw: 80, eccCw: 20, align: [6, 26] }
];

// GF(256) with primitive polynomial 0x11D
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
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, eccLen) {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(str));
  }
  const out = [];
  for (let i = 0; i < str.length; i++) {
    out.push(str.charCodeAt(i) & 0xff);
  }
  return out;
}

function encodeDataCodewords(bytes, dataCw) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  // Character count (8 bits for versions 1-9)
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const totalBits = dataCw * 8;
  const term = Math.min(4, totalBits - bits.length);
  pushBits(0, term);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(dataCw);
  let cwIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords[cwIdx++] = byte;
  }

  // Alternating pad bytes 0xEC, 0x11
  let padToggle = true;
  while (cwIdx < dataCw) {
    codewords[cwIdx++] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return codewords;
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 4; v++) {
    // 4-bit mode + 8-bit length = 12 bits -> max bytes = dataCw - 2
    if (byteLen <= VERSIONS[v].dataCw - 2) return v;
  }
  throw new Error('QR payload too long for versions 1-4');
}

function buildMatrix(text) {
  const bytes = utf8Bytes(String(text || ''));
  const version = chooseVersion(bytes.length);
  const spec = VERSIONS[version];
  const n = spec.size;

  const data = encodeDataCodewords(bytes, spec.dataCw);
  const ecc = rsComputeEcc(data, spec.eccCw);
  const allCw = new Uint8Array(data.length + ecc.length);
  allCw.set(data, 0);
  allCw.set(ecc, data.length);

  // -1 = empty, 0 = white, 1 = dark
  const mat = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setModule = (r, c, dark, func = true) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    mat[r][c] = dark ? 1 : 0;
    if (func) isFunc[r][c] = 1;
  };

  // Finder patterns (7x7 + 1-module white separator)
  const placeFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
        const inOuter = r === 0 || r === 6 || c === 0 || c === 6;
        const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const inSep = r === -1 || r === 7 || c === -1 || c === 7;
        setModule(rr, cc, !inSep && (inOuter || inInner), true);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns (5x5), skipping overlaps with finder patterns
  if (spec.align.length >= 2) {
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setModule(ar + dr, ac + dc, dark, true);
          }
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Dark module
  setModule(4 * version + 9, 8, true, true);

  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    isFunc[8][n - 1 - i] = 1;
    isFunc[n - 1 - i][8] = 1;
  }

  // Place data + ECC bits in upward/downward 2-column zigzag
  const bitStream = [];
  for (const cw of allCw) {
    for (let i = 7; i >= 0; i--) bitStream.push((cw >> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // skip vertical timing pattern
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = rightCol + dc;
        if (!isFunc[r][c]) {
          const bit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
          // Apply Mask 0: (r + c) % 2 === 0
          const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
          mat[r][c] = masked;
        }
      }
    }
    upward = !upward;
  }

  // Format information for Level L (01) + Mask 0 (000) -> BCH + XOR 0x5412 = 0x77C4 (111011111000100)
  const formatBits = 0x77c4;
  const fBit = (i) => ((formatBits >> i) & 1) === 1;

  // Copy 1: around top-left finder
  const tlCoordsRow = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = tlCoordsRow[i];
    mat[r][c] = fBit(14 - i) ? 1 : 0;
  }

  // Copy 2: bottom-left vertical (MSB 14..8) + top-right horizontal (LSB 7..0)
  for (let i = 0; i < 7; i++) {
    mat[n - 1 - i][8] = fBit(14 - i) ? 1 : 0;
  }
  for (let i = 0; i < 8; i++) {
    mat[8][n - 8 + i] = fBit(7 - i) ? 1 : 0;
  }

  return mat;
}

export function renderQrSvg(text, { size = 188, fg = '#101216', bg = '#ffffff' } = {}) {
  const mat = buildMatrix(text);
  const n = mat.length;
  const quiet = 4;
  const total = n + quiet * 2;
  const paths = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c] === 1) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="iPad 扫码连接二维码"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${paths.join('')}" fill="${fg}"/></svg>`;
}
