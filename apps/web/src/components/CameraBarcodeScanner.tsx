import React, { useCallback, useEffect, useRef, useState } from 'react';
import { parseScannedBoxPayload, type ParsedBoxScan } from '@pos/shared';
import { Camera, CheckCircle2, Flashlight, RefreshCw, ScanBarcode, Send, X } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface Props {
  title?: string;
  mode: 'dual-imei' | 'single';
  relayTarget?: 'INVENTORY' | 'BILLING';
  onResult: (scan: ParsedBoxScan) => void;
  onClose: () => void;
}

function playBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1046.5; // Crisp C6 POS beep
    gain.gain.value = 0.12;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
    setTimeout(() => void ctx.close(), 180);
  } catch {
    // Ignore blocked audio context
  }
}

const SUPPORTED_FORMATS = [
  'code_128',
  'code_39',
  'code_93',
  'ean_13',
  'ean_8',
  'upc_a',
  'itf',
  'qr_code',
  'data_matrix',
  'pdf417',
];

export const CameraBarcodeScanner: React.FC<Props> = ({
  title = 'Scan Mobile Box Barcode / QR',
  mode,
  relayTarget,
  onResult,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const zxingStopRef = useRef<(() => void) | null>(null);
  const lastSeenRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const capturedRef = useRef<{ imeis: string[]; serialNo: string | null; rawCode: string }>({
    imeis: [],
    serialNo: null,
    rawCode: '',
  });
  const finishedRef = useRef(false);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [engineLabel, setEngineLabel] = useState<'Detecting...' | 'Hardware Scanner' | 'Universal ZXing'>('Detecting...');
  const [capturedImeis, setCapturedImeis] = useState<string[]>([]);
  const [capturedSerial, setCapturedSerial] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [relayToPc, setRelayToPc] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState(
    mode === 'dual-imei'
      ? 'Point camera at IMEI 1 barcode or box QR code.'
      : 'Point camera at smartphone box barcode, QR code, or accessory SKU.',
  );

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (zxingStopRef.current) {
      try {
        zxingStopRef.current();
      } catch {
        // Ignore cleanup errors
      }
      zxingStopRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const finalize = useCallback(
    (payload: ParsedBoxScan) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      stopCamera();
      if (relayToPc && relayTarget) {
        void apiFetch('/api/scanner/relay', {
          method: 'POST',
          body: JSON.stringify({
            imeis: payload.imeis,
            serialNo: payload.serialNo,
            rawCode: payload.rawCode,
            target: relayTarget,
          }),
        }).catch(() => {});
      }
      onResult(payload);
    },
    [onResult, relayTarget, relayToPc, stopCamera],
  );

  const handleDecodedRaw = useCallback(
    (rawValue: string) => {
      if (finishedRef.current) return;
      const clean = rawValue.trim();
      if (!clean) return;
      const now = Date.now();
      // Debounce duplicate frames within 1.2s
      if (lastSeenRef.current.code === clean && now - lastSeenRef.current.at < 1200) return;
      lastSeenRef.current = { code: clean, at: now };

      const parsed = parseScannedBoxPayload(clean);

      if (mode === 'single') {
        playBeep();
        finalize(parsed);
        return;
      }

      // Dual-IMEI capture mode (for adding a new smartphone to inventory!)
      if (parsed.imeis.length === 0) {
        setHint(`Read "${clean.slice(0, 28)}" — waiting for a valid 15-digit IMEI barcode/QR.`);
        return;
      }

      const merged = new Set(capturedRef.current.imeis);
      let addedNew = false;
      for (const im of parsed.imeis) {
        if (!merged.has(im) && merged.size < 2) {
          merged.add(im);
          addedNew = true;
        }
      }

      if (!addedNew) return;
      playBeep();

      const nextImeis = Array.from(merged);
      const nextSerial = parsed.serialNo ?? capturedRef.current.serialNo;
      capturedRef.current = { imeis: nextImeis, serialNo: nextSerial, rawCode: clean };
      setCapturedImeis(nextImeis);
      if (nextSerial) setCapturedSerial(nextSerial);

      if (nextImeis.length >= 2) {
        finalize({ imeis: nextImeis, serialNo: nextSerial, rawCode: clean });
      } else {
        setHint('IMEI 1 captured! Now aim at IMEI 2 barcode, or tap "Use 1 IMEI" below.');
      }
    },
    [finalize, mode],
  );

  useEffect(() => {
    let cancelled = false;
    finishedRef.current = false;

    async function startScanner() {
      setError('');
      setTorchSupported(false);
      setTorchOn(false);
      stopCamera();

      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera API unavailable. Ensure you are on HTTPS or localhost, or use Photo OCR / Manual entry.');
        return;
      }

      const constraints: MediaStreamConstraints = {
        audio: false,
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Permission denied';
        setError(`Could not open camera (${msg}). Allow camera permission in browser/app settings, or use Photo OCR.`);
        return;
      }

      if (cancelled) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      streamRef.current = stream;

      // Enumerate available cameras once permission is granted (rear/front/USB webcam)
      try {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const vids = devs.filter((d) => d.kind === 'videoinput');
        setCameras(vids);
      } catch {
        // Ignore device list failure
      }

      // Detect torch capability on active video track
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        const caps = (videoTrack.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorchSupported(Boolean(caps.torch));
      }

      const videoEl = videoRef.current;
      if (!videoEl) return;
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});

      // Tier 1: Hardware-Accelerated Native BarcodeDetector (Windows WebView2, Chrome, Edge, Android APK)
      const NativeCtor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      if (NativeCtor) {
        try {
          const supported = NativeCtor.getSupportedFormats ? await NativeCtor.getSupportedFormats() : SUPPORTED_FORMATS;
          const formats = SUPPORTED_FORMATS.filter((f) => supported.includes(f));
          if (formats.length > 0) {
            const detector = new NativeCtor({ formats });
            setEngineLabel('Hardware Scanner');

            const loop = async () => {
              if (cancelled || finishedRef.current || !videoRef.current) return;
              if (videoRef.current.readyState >= 2) {
                try {
                  const hits = await detector.detect(videoRef.current);
                  for (const h of hits) {
                    if (h.rawValue) handleDecodedRaw(h.rawValue);
                  }
                } catch {
                  // Frame decode skip
                }
              }
              if (!cancelled && !finishedRef.current) {
                rafRef.current = requestAnimationFrame(() => void loop());
              }
            };
            rafRef.current = requestAnimationFrame(() => void loop());
            return;
          }
        } catch {
          // Fall through cleanly to ZXing universal fallback
        }
      }

      // Tier 2: Offline Universal ZXing Fallback (Firefox, Safari, older devices)
      try {
        setEngineLabel('Universal ZXing');
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (cancelled || finishedRef.current || !videoRef.current) return;

        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.CODE_93,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.ITF,
          BarcodeFormat.QR_CODE,
          BarcodeFormat.DATA_MATRIX,
          BarcodeFormat.PDF_417,
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);

        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 });
        const controls = await reader.decodeFromStream(stream, videoRef.current, (result) => {
          if (result) {
            handleDecodedRaw(result.getText());
          }
        });
        zxingStopRef.current = () => controls.stop();
      } catch {
        setError('Live scanner could not start on this browser. Use "Scan Photo (OCR)" or manual IMEI entry.');
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [deviceId, handleDecodedRaw, stopCamera]);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // Torch unsupported on this device
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-700 bg-slate-950 text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <ScanBarcode className="h-4 w-4 text-blue-400" />
            <div>
              <h3 className="text-sm font-bold">{title}</h3>
              <div className="text-[10.5px] text-slate-400">
                1D Barcode (Code 128/39) &amp; QR • {engineLabel}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Video Viewport */}
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-black">
          <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />

          {/* Clean Precision Targeting Reticle */}
          {!error && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-40 w-[82%] max-w-sm rounded-lg border-2 border-blue-400/80 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]">
                <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 bg-blue-400/90" />
                <div className="absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-slate-950/80 px-2 py-0.5 text-[10px] font-semibold text-blue-200">
                  Align IMEI Barcode or Box QR inside frame
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/95 p-6 text-center">
              <Camera className="mb-2 h-8 w-8 text-rose-400" />
              <p className="text-xs font-medium text-rose-200">{error}</p>
            </div>
          )}
        </div>

        {/* Captured IMEI Progress + Controls */}
        <div className="space-y-3 bg-slate-900 px-4 py-3.5 text-xs">
          <div className="text-slate-300">{hint}</div>

          {capturedImeis.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {capturedImeis.map((im, idx) => (
                <span
                  key={im}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/70 px-2.5 py-1 font-mono-num text-[11px] font-bold text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> IMEI {idx + 1}: {im}
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {cameras.length > 1 && (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1">
                  <RefreshCw className="h-3 w-3 text-slate-400" />
                  <select
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    className="max-w-40 bg-transparent text-[11px] text-slate-200 focus:outline-none"
                  >
                    <option value="" className="bg-slate-900">
                      Auto (Back / Primary)
                    </option>
                    {cameras.map((cam, i) => (
                      <option key={cam.deviceId} value={cam.deviceId} className="bg-slate-900">
                        {cam.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                    torchOn
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-700 bg-slate-800 text-slate-200'
                  }`}
                >
                  <Flashlight className="h-3 w-3" /> {torchOn ? 'Flash ON' : 'Flash'}
                </button>
              )}

              {relayTarget && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200">
                  <input
                    type="checkbox"
                    checked={relayToPc}
                    onChange={(e) => setRelayToPc(e.target.checked)}
                    className="h-3 w-3 rounded"
                  />
                  <Send className="h-3 w-3 text-blue-400" /> Send to Shop PC
                </label>
              )}
            </div>

            {mode === 'dual-imei' && capturedImeis.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  finalize({
                    imeis: capturedImeis,
                    serialNo: capturedSerial,
                    rawCode: capturedRef.current.rawCode,
                  })
                }
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Use {capturedImeis.length} IMEI &amp; Fill
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
