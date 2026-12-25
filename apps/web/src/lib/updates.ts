import {
  isNewerVersion,
  isPrereleaseVersion,
  type AppReleaseInfo,
  type UpdateChannel,
} from '@pos/shared';
import { apiFetch } from './api';
import { detectAppPlatform, openExternalUrl } from './externalShare';

export const UPDATE_CHANNEL_STORAGE_KEY = 'pos_update_channel_v1';
export const DISMISSED_UPDATE_KEY = 'pos_dismissed_update_ver_v1';

export const CURRENT_APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0-rc.7';

export function getDefaultUpdateChannel(currentVersion: string = CURRENT_APP_VERSION): UpdateChannel {
  return isPrereleaseVersion(currentVersion) ? 'development' : 'stable';
}

export function getStoredUpdateChannel(currentVersion: string = CURRENT_APP_VERSION): UpdateChannel {
  try {
    const raw = localStorage.getItem(UPDATE_CHANNEL_STORAGE_KEY);
    if (raw === 'stable' || raw === 'development') return raw;
  } catch {
    // Ignore storage restriction
  }
  return getDefaultUpdateChannel(currentVersion);
}

export function saveUpdateChannel(channel: UpdateChannel): void {
  try {
    localStorage.setItem(UPDATE_CHANNEL_STORAGE_KEY, channel);
    localStorage.removeItem(DISMISSED_UPDATE_KEY);
  } catch {
    // Ignore storage error
  }
}

export function getDismissedUpdateVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_UPDATE_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    localStorage.setItem(DISMISSED_UPDATE_KEY, version);
  } catch {
    // Ignore storage error
  }
}

export interface UpdateCheckResult {
  channel: UpdateChannel;
  currentVersion: string;
  updateAvailable: boolean;
  latest: AppReleaseInfo | null;
  unavailable?: boolean;
}

export async function checkForAppUpdate(
  channel: UpdateChannel = getStoredUpdateChannel(),
  currentVersion: string = CURRENT_APP_VERSION,
): Promise<UpdateCheckResult> {
  const res = await apiFetch<{
    channel: UpdateChannel;
    hasRelease: boolean;
    latest: AppReleaseInfo | null;
    unavailable?: boolean;
  }>(`/api/app-updates/latest?channel=${encodeURIComponent(channel)}`);

  const updateAvailable = Boolean(res.latest && isNewerVersion(res.latest.version, currentVersion));
  return {
    channel: res.channel,
    currentVersion,
    updateAvailable,
    latest: res.latest,
    unavailable: res.unavailable,
  };
}

export type UpdateProgressStage = 'downloading' | 'ready' | 'permission' | 'installing' | 'error';

interface UpdateBridgeWindow extends Window {
  AndroidNative?: {
    downloadAndInstallApk?: (url: string, versionLabel: string) => boolean;
  };
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
  __onPosUpdateProgress?: (percent: number, stage: UpdateProgressStage, detail?: string) => void;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

/**
 * Triggers seamless in-app download + install on Android APK & Windows EXE,
 * or opens the direct installer/release download on Web.
 */
export async function launchPlatformUpdate(
  release: AppReleaseInfo,
  onProgress?: (percent: number, stage: UpdateProgressStage, detail?: string) => void,
): Promise<{ ok: boolean; mode: 'android-native' | 'windows-native' | 'browser' | 'missing-asset'; detail?: string }> {
  const platform = detectAppPlatform();
  const win = typeof window !== 'undefined' ? (window as unknown as UpdateBridgeWindow) : null;

  if (platform === 'android') {
    const apk = release.android;
    if (!apk?.url) return { ok: false, mode: 'missing-asset', detail: 'Android APK not attached to this release.' };

    if (typeof win?.AndroidNative?.downloadAndInstallApk === 'function') {
      win.__onPosUpdateProgress = (pct, stage, detail) => {
        onProgress?.(pct, stage, detail);
      };
      const started = Boolean(win.AndroidNative.downloadAndInstallApk(apk.url, release.version));
      if (started) {
        return { ok: true, mode: 'android-native' };
      }
    }
    const opened = await openExternalUrl(apk.url);
    return { ok: opened.ok, mode: 'browser' };
  }

  if (platform === 'windows') {
    const exe = release.windows;
    if (!exe?.url) return { ok: false, mode: 'missing-asset', detail: 'Windows installer not attached to this release.' };

    if (typeof win?.__TAURI_INTERNALS__?.invoke === 'function') {
      try {
        onProgress?.(35, 'downloading', 'Downloading Windows installer...');
        await win.__TAURI_INTERNALS__.invoke('download_and_launch_windows_update', {
          url: exe.url,
          versionLabel: release.version,
        });
        onProgress?.(100, 'installing', 'Windows update installer launched!');
        return { ok: true, mode: 'windows-native' };
      } catch (err) {
        // Graceful fallback to external browser download if Rust command fails
        const opened = await openExternalUrl(exe.url);
        return {
          ok: opened.ok,
          mode: 'browser',
          detail: err instanceof Error ? err.message : undefined,
        };
      }
    }
    const opened = await openExternalUrl(exe.url);
    return { ok: opened.ok, mode: 'browser' };
  }

  // Web SPA: open GitHub release page (or reload for latest web assets)
  const targetUrl = release.htmlUrl || release.android?.url || release.windows?.url;
  if (targetUrl) {
    const opened = await openExternalUrl(targetUrl);
    return { ok: opened.ok, mode: 'browser' };
  }
  return { ok: false, mode: 'missing-asset' };
}
