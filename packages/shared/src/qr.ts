/**
 * Self-contained ISO/IEC 18004 QR Code Vector SVG Generator (Byte Mode, Level M, Versions 1-8).
 * Works 100% offline in Browser, Tauri Windows, Capacitor Android, and Node with zero dependencies.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP[i] = EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0;
}

function rsPoly(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j] ?? 0) ^ (poly[j] ?? 0);
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(poly[j] ?? 0, EXP[i] ?? 0);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: number[], ecLen: number): number[] {
  const gen = rsPoly(ecLen);
  const res = new Array<number>(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ (res[0] ?? 0);
    for (let i = 0; i < ecLen - 1; i++) res[i] = res[i + 1] ?? 0;
    res[ecLen - 1] = 0;
    for (let i = 0; i < ecLen; i++) {
      res[i] = (res[i] ?? 0) ^ gfMul(gen[i + 1] ?? 0, factor);
    }
  }
  return res;
}

interface QrVersionSpec {
  size: number;
  totalData: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  align: number[];
}

// ISO/IEC 18004 Level M specs for Versions 1..8 (handles up to 152 UTF-8 bytes — plenty for UPI URIs!)
const SPECS_M: Record<number, QrVersionSpec> = {
  1: { size: 21, totalData: 16, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  2: { size: 25, totalData: 28, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  3: { size: 29, totalData: 44, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  4: { size: 33, totalData: 64, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  5: { size: 37, totalData: 86, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  6: { size: 41, totalData: 108, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  7: { size: 45, totalData: 124, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  8: { size: 49, totalData: 154, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
};

// Version info bits for v7 & v8 (18-bit BCH)
const VERSION_INFO: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
};

export function encodeQrSvg(text: string, fgColor = '#0f172a'): string {
  const bytes = new TextEncoder().encode(text);
  let ver = 1;
  while (ver <= 8 && bytes.length + 2 > (SPECS_M[ver]?.totalData ?? 0)) ver++;
  const spec = SPECS_M[ver];
  if (!spec) {
    throw new Error('QR payload exceeds supported length (max 152 bytes)');
  }

  const { size, totalData, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, align } = spec;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < totalData * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] ?? 0);
    codewords.push(v);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < totalData) codewords.push(padBytes[pi++ % 2] ?? 0xec);

  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (let b = 0; b < g1Blocks; b++) {
    const slice = codewords.slice(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
  }
  for (let b = 0; b < g2Blocks; b++) {
    const slice = codewords.slice(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
  }

  const finalCW: number[] = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) finalCW.push(blk[i] ?? 0);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      finalCW.push(blk[i] ?? 0);
    }
  }

  const mat: Int8Array[] = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const isFn: Uint8Array[] = Array.from({ length: size }, () => new Uint8Array(size));
  const setFn = (r: number, c: number, v: number) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      mat[r]![c] = v;
      isFn[r]![c] = 1;
    }
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        const v = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (d === 0 || d === 1 || d === 3) ? 1 : 0;
        setFn(r0 + dr, c0 + dc, v);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, i % 2 === 0 ? 1 : 0);
    setFn(i, 6, i % 2 === 0 ? 1 : 0);
  }

  for (const r of align) {
    for (const c of align) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFn(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFn[8]![i]) setFn(8, i, 0);
    if (!isFn[i]![8]) setFn(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFn(8, size - 1 - i, 0);
    setFn(size - 1 - i, 8, 0);
  }
  setFn(size - 8, 8, 1);

  // Version info for v >= 7
  const vInfo = VERSION_INFO[ver];
  if (vInfo !== undefined) {
    for (let i = 0; i < 18; i++) {
      const bit = (vInfo >> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  const allBits: number[] = [];
  for (const cw of finalCW) {
    for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
  }

  let bi = 0;
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = up ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFn[row]![c]) {
          mat[row]![c] = bi < allBits.length ? (allBits[bi++] ?? 0) : 0;
        }
      }
    }
    up = !up;
  }

  // Mask 0: (r + c) % 2 === 0 -> Format bits EC=M (00), Mask=000 -> 0x5412
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFn[r]![c] && (r + c) % 2 === 0) {
        mat[r]![c] = (mat[r]![c] ?? 0) ^ 1;
      }
    }
  }

  const fmt = 0x5412;
  const coordsA: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coordsB: [number, number][] = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
    [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
    [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> (14 - i)) & 1;
    const [ar, ac] = coordsA[i]!;
    const [br, bc] = coordsB[i]!;
    mat[ar]![ac] = bit;
    mat[br]![bc] = bit;
  }

  const q = 3;
  const dim = size + q * 2;
  let paths = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mat[r]![c] === 1) paths += `M${c + q},${r + q}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${paths}" fill="${fgColor}"/></svg>`;
}

export function buildUpiUri(params: {
  upiId: string;
  shopName: string;
  amountPaise?: number;
  note?: string;
}): string {
  const qs = new URLSearchParams();
  qs.set('pa', params.upiId.trim());
  qs.set('pn', params.shopName.trim().slice(0, 40));
  qs.set('cu', 'INR');
  if (params.amountPaise && params.amountPaise > 0) {
    qs.set('am', (params.amountPaise / 100).toFixed(2));
  }
  if (params.note) {
    qs.set('tn', params.note.trim().slice(0, 32));
  }
  return `upi://pay?${qs.toString()}`;
}
