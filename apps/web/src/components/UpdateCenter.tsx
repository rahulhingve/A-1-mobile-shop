import React, { useCallback, useEffect, useState } from 'react';
import type { AppReleaseInfo, UpdateChannel } from '@pos/shared';
import { ArrowDownToLine, CheckCircle2, RefreshCw, Sparkles, X } from 'lucide-react';
import { detectAppPlatform } from '../lib/externalShare';
import {
  CURRENT_APP_VERSION,
  checkForAppUpdate,
  dismissUpdateVersion,
  formatBytes,
  getDismissedUpdateVersion,
  getStoredUpdateChannel,
  launchPlatformUpdate,
  saveUpdateChannel,
  type UpdateProgressStage,
} from '../lib/updates';
import { ActionButton, useToast } from './UiPrimitives';

/**
 * Automatic Update Notification Banner — checks silently on launch & every 4 hours,
 * alerts the user whenever a newer Stable or Development (RC) build is published,
 * and launches 1-click native updates on Android APK & Windows EXE!
 */
export const UpdateNotificationBanner: React.FC = () => {
  const toast = useToast();
  const [channel, setChannel] = useState<UpdateChannel>(() => getStoredUpdateChannel());
  const [available, setAvailable] = useState<AppReleaseInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<{ pct: number; stage: UpdateProgressStage; detail?: string } | null>(null);

  const runCheck = useCallback(async (ch: UpdateChannel) => {
    try {
      const res = await checkForAppUpdate(ch);
      if (res.updateAvailable && res.latest && getDismissedUpdateVersion() !== res.latest.version) {
        setAvailable(res.latest);
        setDismissed(false);
      } else {
        setAvailable(null);
      }
    } catch {
      // Silent background check — never bother user if offline
    }
  }, []);

  useEffect(() => {
    void runCheck(channel);
    const interval = window.setInterval(() => void runCheck(channel), 4 * 60 * 60 * 1000);
    const onChannelEvent = () => {
      const next = getStoredUpdateChannel();
      setChannel(next);
      void runCheck(next);
    };
    window.addEventListener('pos-update-channel-changed', onChannelEvent);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pos-update-channel-changed', onChannelEvent);
    };
  }, [channel, runCheck]);

  if (!available || dismissed) return null;

  const platform = detectAppPlatform();
  const asset = platform === 'android' ? available.android : platform === 'windows' ? available.windows : null;
  const sizeLabel = asset?.sizeBytes ? formatBytes(asset.sizeBytes) : '';

  async function handleUpdateNow() {
    if (!available || updating) return;
    setUpdating(true);
    setProgress({ pct: 10, stage: 'downloading', detail: 'Starting download...' });
    const res = await launchPlatformUpdate(available, (pct, stage, detail) => {
      setProgress({ pct, stage, detail });
      if (stage === 'installing') {
        setUpdating(false);
        toast.success('Update installer launched! Follow prompt to finish upgrading.');
      } else if (stage === 'permission') {
        setUpdating(false);
        toast.info('Allow "Install Unknown Apps" once — update will resume automatically!');
      } else if (stage === 'error') {
        setUpdating(false);
        toast.error(detail || 'Update download failed. Try again.');
      }
    });
    if (res.mode === 'browser' && res.ok) {
      setUpdating(false);
      setProgress(null);
      toast.success('Opening update download...');
    } else if (!res.ok) {
      setUpdating(false);
      setProgress(null);
      toast.error(res.detail || 'Update package unavailable for this device.');
    }
  }

  return (
    <div
      role="region"
      aria-label="App update available"
      className="no-print mx-3.5 mt-3 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 shadow-sm dark:border-indigo-500/35 dark:bg-indigo-950/60 sm:mx-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-indigo-950 dark:text-indigo-100">
              <span>New Update Ready: v{available.version}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  available.isPrerelease
                    ? 'bg-amber-200/80 text-amber-950 dark:bg-amber-500/25 dark:text-amber-200'
                    : 'bg-emerald-200/80 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-200'
                }`}
              >
                {available.isPrerelease ? 'Development (RC)' : 'Stable'}
              </span>
              {sizeLabel && <span className="font-mono-num text-[10.5px] font-medium opacity-75">({sizeLabel})</span>}
            </div>
            <div className="truncate text-[11px] text-indigo-800 dark:text-indigo-300">
              {progress?.detail || `Installed: v${CURRENT_APP_VERSION} • One-tap upgrade without losing data.`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <ActionButton
            loading={updating}
            loadingText={progress ? `${progress.pct}%` : 'Updating...'}
            onClick={() => void handleUpdateNow()}
            icon={<ArrowDownToLine className="h-3.5 w-3.5" />}
            className="px-3 py-1.5 text-xs"
          >
            Update Now
          </ActionButton>
          <button
            type="button"
            aria-label="Dismiss update notification"
            onClick={() => {
              dismissUpdateVersion(available.version);
              setDismissed(true);
            }}
            className="rounded-lg p-1.5 text-indigo-700 hover:bg-indigo-100 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {progress && progress.stage === 'downloading' && (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-indigo-200 dark:bg-indigo-900">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all duration-200 dark:bg-indigo-400"
            style={{ width: `${Math.max(8, progress.pct)}%` }}
          />
        </div>
      )}
    </div>
  );
};

/**
 * Update Channel Switcher (Stable vs Development RC) + Manual Check Card
 * Embedded in Settings and Mobile More Drawer!
 */
export const UpdateSettingsCard: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const toast = useToast();
  const [channel, setChannel] = useState<UpdateChannel>(() => getStoredUpdateChannel());
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [statusNote, setStatusNote] = useState<string>('');
  const [foundRelease, setFoundRelease] = useState<AppReleaseInfo | null>(null);

  const platform = detectAppPlatform();
  const platformLabel =
    platform === 'android' ? 'Android APK' : platform === 'windows' ? 'Windows Desktop' : 'Web App';

  async function handleCheck(targetChannel: UpdateChannel) {
    setChecking(true);
    setStatusNote('');
    try {
      const res = await checkForAppUpdate(targetChannel);
      if (res.unavailable) {
        setFoundRelease(null);
        setStatusNote('Update server unreachable right now. Check internet & retry.');
      } else if (!res.latest) {
        setFoundRelease(null);
        setStatusNote(
          targetChannel === 'stable'
            ? 'No Stable release published yet. Switch to Development (RC) for preview builds.'
            : 'No builds found yet.',
        );
      } else if (res.updateAvailable) {
        setFoundRelease(res.latest);
        setStatusNote(`Update available: v${res.latest.version}`);
        toast.info(`New ${targetChannel} update v${res.latest.version} is available!`);
      } else {
        setFoundRelease(null);
        setStatusNote(`Up to date on v${CURRENT_APP_VERSION} (${targetChannel} channel).`);
      }
    } catch {
      setStatusNote('Could not check for updates while offline.');
    } finally {
      setChecking(false);
    }
  }

  function handleSelectChannel(next: UpdateChannel) {
    setChannel(next);
    saveUpdateChannel(next);
    window.dispatchEvent(new Event('pos-update-channel-changed'));
    void handleCheck(next);
  }

  async function handleInstall() {
    if (!foundRelease || updating) return;
    setUpdating(true);
    setProgressPct(10);
    const res = await launchPlatformUpdate(foundRelease, (pct, stage, detail) => {
      setProgressPct(pct);
      if (stage === 'installing') {
        setUpdating(false);
        toast.success('Installer opened — tap Update to upgrade cleanly!');
      } else if (stage === 'permission') {
        setUpdating(false);
        toast.info('Allow "Install Unknown Apps" once — update resumes automatically.');
      } else if (stage === 'error') {
        setUpdating(false);
        setProgressPct(null);
        toast.error(detail || 'Update failed');
      }
    });
    if (res.mode === 'browser' && res.ok) {
      setUpdating(false);
      setProgressPct(null);
      toast.success('Opening update download...');
    } else if (!res.ok) {
      setUpdating(false);
      setProgressPct(null);
      toast.error(res.detail || 'No installer found for this platform.');
    }
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827] ${
        compact ? 'p-3.5' : 'p-5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold text-slate-900 dark:text-white">
            App Updates &amp; Channel
          </div>
          <div className="mt-0.5 font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
            Installed: v{CURRENT_APP_VERSION} • {platformLabel}
          </div>
        </div>
        <ActionButton
          variant="secondary"
          loading={checking}
          loadingText="Checking..."
          onClick={() => void handleCheck(channel)}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          className="px-3 py-1.5 text-xs"
        >
          Check Updates
        </ActionButton>
      </div>

      <div className="mt-3">
        <div className="mb-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
          Update Channel
        </div>
        <div
          role="group"
          aria-label="Update channel"
          className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900/70"
        >
          <button
            type="button"
            onClick={() => handleSelectChannel('stable')}
            className={`rounded-md py-1.5 text-xs font-semibold transition ${
              channel === 'stable'
                ? 'bg-white text-emerald-700 shadow-sm dark:bg-slate-800 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Stable (Recommended)
          </button>
          <button
            type="button"
            onClick={() => handleSelectChannel('development')}
            className={`rounded-md py-1.5 text-xs font-semibold transition ${
              channel === 'development'
                ? 'bg-white text-amber-700 shadow-sm dark:bg-slate-800 dark:text-amber-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Development (RC)
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700 dark:bg-slate-900/70 dark:text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            {!foundRelease && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
            {statusNote}
          </span>
          {foundRelease && (
            <ActionButton
              loading={updating}
              loadingText={progressPct ? `${progressPct}%` : 'Downloading...'}
              onClick={() => void handleInstall()}
              icon={<ArrowDownToLine className="h-3.5 w-3.5" />}
              className="shrink-0 px-3 py-1 text-xs"
            >
              Update Now
            </ActionButton>
          )}
        </div>
      )}
    </div>
  );
};
