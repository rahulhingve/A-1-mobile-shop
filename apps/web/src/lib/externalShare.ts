import { buildWhatsAppUrl } from '@pos/shared';

interface AndroidNativeBridge {
  openExternalUrl?: (url: string) => boolean;
  shareText?: (title: string, text: string) => boolean;
  printDocument?: (jobName: string, paperSize: string) => boolean;
  downloadAndInstallApk?: (apkUrl: string, versionLabel: string) => boolean;
  setDarkMode?: (darkMode: boolean) => void;
}

interface TauriInternalsLike {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

interface ExtendedWindow extends Window {
  AndroidNative?: AndroidNativeBridge;
  __TAURI_INTERNALS__?: TauriInternalsLike;
}

function getWin(): ExtendedWindow | null {
  return typeof window !== 'undefined' ? (window as unknown as ExtendedWindow) : null;
}

const SAFE_EXTERNAL_PROTOCOLS = ['https:', 'http:', 'whatsapp:', 'tel:', 'mailto:'];

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return SAFE_EXTERNAL_PROTOCOLS.includes(parsed.protocol.toLowerCase());
  } catch {
    return false;
  }
}

export function detectAppPlatform(): 'android' | 'windows' | 'web' {
  const win = getWin();
  if (typeof win?.AndroidNative?.openExternalUrl === 'function') return 'android';
  if (typeof win?.__TAURI_INTERNALS__?.invoke === 'function') return 'windows';
  return 'web';
}

/**
 * Resolves the real public origin for customer-facing share links (/bill/:token).
 * Never emits internal wrapper origins like `https://localhost` (Capacitor Android)
 * or `http://tauri.localhost` (Tauri Windows) when VITE_API_BASE_URL is configured.
 */
export function getPublicWebOrigin(
  envApiBase: string | undefined = import.meta.env.VITE_API_BASE_URL as string | undefined,
  currentOrigin: string | undefined = typeof window !== 'undefined' ? window.location.origin : undefined,
): string {
  const configured = envApiBase?.trim().replace(/\/$/, '') || '';
  const origin = currentOrigin?.trim().replace(/\/$/, '') || '';

  const isLocalWrapperOrigin =
    !origin ||
    origin === 'null' ||
    /^https?:\/\/(localhost|127\.0\.0\.1|tauri\.localhost)(:\d+)?$/i.test(origin) ||
    /^(tauri|capacitor|file):\/\//i.test(origin);

  if (isLocalWrapperOrigin && configured) {
    return configured;
  }
  return origin || configured;
}

export function buildPublicBillUrl(
  publicShareToken: string | null | undefined,
  envApiBase?: string,
  currentOrigin?: string,
): string | undefined {
  if (!publicShareToken) return undefined;
  const origin = getPublicWebOrigin(envApiBase, currentOrigin);
  if (!origin) return undefined;
  return `${origin}/bill/${encodeURIComponent(publicShareToken)}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }
  try {
    if (typeof document === 'undefined') return false;
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export type ExternalOpenMethod = 'android' | 'tauri' | 'web' | 'blocked';

export async function openExternalUrl(url: string): Promise<{ ok: boolean; method: ExternalOpenMethod }> {
  if (!isSafeExternalUrl(url)) {
    return { ok: false, method: 'blocked' };
  }
  const win = getWin();
  if (!win) return { ok: false, method: 'blocked' };

  if (typeof win.AndroidNative?.openExternalUrl === 'function') {
    try {
      const ok = Boolean(win.AndroidNative.openExternalUrl(url));
      if (ok) return { ok: true, method: 'android' };
    } catch {
      // Fall through to browser launch
    }
  }

  if (typeof win.__TAURI_INTERNALS__?.invoke === 'function') {
    try {
      await win.__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url });
      return { ok: true, method: 'tauri' };
    } catch {
      // Fall through to anchor/window.open fallback
    }
  }

  try {
    const popup = win.open(url, '_blank', 'noopener,noreferrer');
    if (popup) return { ok: true, method: 'web' };
  } catch {
    // Fall through to synthetic anchor click
  }

  try {
    const a = win.document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    win.document.body.appendChild(a);
    a.click();
    win.document.body.removeChild(a);
    return { ok: true, method: 'web' };
  } catch {
    return { ok: false, method: 'blocked' };
  }
}

export async function shareToWhatsApp(
  phone: string,
  message: string,
): Promise<{ ok: boolean; url: string; method: ExternalOpenMethod; copiedFallback?: boolean }> {
  const url = buildWhatsAppUrl(phone, message);
  const res = await openExternalUrl(url);
  if (res.ok) {
    return { ok: true, url, method: res.method };
  }
  const copied = await copyTextToClipboard(message);
  return { ok: false, url, method: res.method, copiedFallback: copied };
}

export async function shareMessageNatively(title: string, text: string): Promise<'android' | 'web-share' | 'copied' | 'failed'> {
  const win = getWin();
  if (typeof win?.AndroidNative?.shareText === 'function') {
    try {
      if (win.AndroidNative.shareText(title, text)) return 'android';
    } catch {
      // Fallback below
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'web-share';
    } catch {
      // User dismissed or unsupported -> fall back to clipboard copy
    }
  }
  const copied = await copyTextToClipboard(text);
  return copied ? 'copied' : 'failed';
}

/**
 * Triggers native Android PrintManager (Save as PDF / Wireless Printer) inside the APK,
 * and standard browser/WebView2 print dialog on Windows EXE & Web!
 */
export function triggerNativeOrWebPrint(jobName: string, paperSize: 'A4' | 'A5'): 'android-print' | 'web-print' {
  const styleId = 'pos-dynamic-page-size-style';
  if (typeof document !== 'undefined') {
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent =
      paperSize === 'A5'
        ? '@page { size: A5 portrait; margin: 5mm; }'
        : '@page { size: A4 portrait; margin: 6mm; }';
  }

  const win = getWin();
  if (typeof win?.AndroidNative?.printDocument === 'function') {
    const ok = Boolean(win.AndroidNative.printDocument(jobName, paperSize));
    if (ok) return 'android-print';
  }
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
  }
  return 'web-print';
}

export function syncNativeDarkMode(darkMode: boolean): void {
  const win = getWin();
  try {
    win?.AndroidNative?.setDarkMode?.(darkMode);
  } catch {
    // Ignore outside Android wrapper
  }
}
