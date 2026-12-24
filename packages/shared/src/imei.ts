/**
 * 15-digit IMEI Luhn checksum validation and OCR extraction utilities.
 */

export function normalizeImei(raw: string): string {
  return raw.replace(/[\s-]/g, '');
}

/**
 * Validates a 15-digit IMEI using the standard Luhn (mod-10) algorithm.
 */
export function isValidImei(raw: string): boolean {
  const digits = normalizeImei(raw);
  if (!/^\d{15}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(digits[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  return expectedCheck === Number(digits[14]);
}

/**
 * Computes a valid Luhn check digit for a 14-digit IMEI prefix (useful for test fixtures).
 */
export function computeImeiCheckDigit(prefix14: string): string {
  if (!/^\d{14}$/.test(prefix14)) {
    throw new Error('IMEI prefix must be exactly 14 digits');
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    let d = Number(prefix14[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Extracts unique, Luhn-valid 15-digit IMEI numbers from raw OCR text scanned from a smartphone box.
 * Also fixes common OCR confusions (O->0, I/l->1, S->5, B->8) inside numeric runs.
 */
export function extractImeisFromOcrText(ocrText: string): string[] {
  const cleaned = ocrText
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8');

  const candidates = new Set<string>();

  // Match 15 contiguous digits or 15 digits separated by spaces/hyphens/slashes
  const regex = /(?<!\d)(?:\d[\s\-/]?){14}\d(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const normalized = match[0].replace(/\D/g, '');
    if (normalized.length === 15 && isValidImei(normalized)) {
      candidates.add(normalized);
    }
  }

  return Array.from(candidates);
}

export interface ParsedBoxScan {
  imeis: string[];
  serialNo: string | null;
  rawCode: string;
}

/**
 * Parses a live camera barcode (Code 128/39/EAN) or QR/DataMatrix payload from a smartphone box.
 * Supports raw 15-digit IMEI barcodes, dual-IMEI QR codes, JSON QR payloads, and accessory SKUs.
 */
export function parseScannedBoxPayload(raw: string): ParsedBoxScan {
  const rawCode = raw.trim();
  const imeis = new Set<string>();

  // Match exact 15-digit numeric runs (digits optionally separated by single space/hyphen)
  const imeiRegex = /(?<!\d)(?:\d[\s-]?){14}\d(?!\d)/g;
  let match: RegExpExecArray | null;
  while ((match = imeiRegex.exec(rawCode)) !== null) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length === 15 && isValidImei(digits)) {
      imeis.add(digits);
    }
  }

  let serialNo: string | null = null;
  const snMatch = rawCode.match(/(?:S\/?N|SERIAL(?:\s*NO\.?)?)\s*[:=#-]?\s*([A-Z0-9]{6,24})/i);
  if (snMatch?.[1]) {
    serialNo = snMatch[1].toUpperCase();
  }

  return {
    imeis: Array.from(imeis),
    serialNo,
    rawCode,
  };
}

