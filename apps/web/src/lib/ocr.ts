import { extractImeisFromOcrText } from '@pos/shared';

/**
 * Lazy-loads Tesseract.js ONLY when the user clicks "Scan IMEI from Photo",
 * keeping initial bundle fast and performing 100% on-device OCR with zero cloud API cost.
 */
export async function scanImeisFromImageFile(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<{ imeis: string[]; rawText: string }> {
  const Tesseract = await import('tesseract.js');
  const result = await Tesseract.recognize(file, 'eng', {
    logger: (m) => {
      if (m.status === 'recognizing text' && onProgress) {
        onProgress(Math.round((m.progress ?? 0) * 100));
      }
    },
  });
  const rawText = result.data.text || '';
  const imeis = extractImeisFromOcrText(rawText);
  return { imeis, rawText };
}
