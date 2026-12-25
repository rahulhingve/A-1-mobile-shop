// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ThemeProvider } from '../lib/theme';
import { ToastProvider } from '../components/UiPrimitives';
import { UpdateNotificationBanner, UpdateSettingsCard } from '../components/UpdateCenter';
import { PublicBillPage } from '../pages/PublicBillPage';
import { UPDATE_CHANNEL_STORAGE_KEY } from '../lib/updates';

function wrap(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <ToastProvider>{ui}</ToastProvider>
    </ThemeProvider>,
  );
}

const NEWER_RC_RELEASE = {
  channel: 'development',
  hasRelease: true,
  latest: {
    tagName: 'v0.9.0-rc.1',
    version: '0.9.0-rc.1',
    isPrerelease: true,
    publishedAt: '2026-12-25T07:00:00Z',
    notes: 'Faster billing & updates',
    htmlUrl: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/tag/v0.9.0-rc.1',
    android: {
      name: 'mobile-shop-pos-android-v0.9.0-rc.1.apk',
      url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/download/v0.9.0-rc.1/mobile-shop-pos-android-v0.9.0-rc.1.apk',
      sizeBytes: 4500000,
    },
    windows: {
      name: 'mobile-shop-pos-windows-v0.9.0-rc.1-setup.exe',
      url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/download/v0.9.0-rc.1/mobile-shop-pos-windows-v0.9.0-rc.1-setup.exe',
      sizeBytes: 2300000,
    },
  },
};

describe('Auto-Update Notification Banner, Stable/Dev Channel Switcher & Public Bill Print', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    delete (window as unknown as Record<string, unknown>).AndroidNative;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it('auto-detects newer release in UpdateNotificationBanner and triggers Android native APK updater', async () => {
    const dlSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { openExternalUrl: () => boolean; downloadAndInstallApk: typeof dlSpy } }).AndroidNative = {
      openExternalUrl: () => true,
      downloadAndInstallApk: dlSpy,
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(NEWER_RC_RELEASE), { status: 200 }),
    );

    wrap(<UpdateNotificationBanner />);
    await waitFor(() => {
      expect(screen.getByText(/New Update Ready: v0.9.0-rc.1/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Update Now/i }));
    await waitFor(() => {
      expect(dlSpy).toHaveBeenCalledWith(NEWER_RC_RELEASE.latest.android.url, '0.9.0-rc.1');
    });
  });

  it('triggers Tauri native download_and_launch_windows_update on Windows desktop EXE', async () => {
    const invokeSpy = vi.fn().mockResolvedValue('C:\\Temp\\setup.exe');
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invokeSpy } }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(NEWER_RC_RELEASE), { status: 200 }),
    );

    wrap(<UpdateNotificationBanner />);
    await waitFor(() => {
      expect(screen.getByText(/New Update Ready: v0.9.0-rc.1/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Update Now/i }));
    await waitFor(() => {
      expect(invokeSpy).toHaveBeenCalledWith('download_and_launch_windows_update', {
        url: NEWER_RC_RELEASE.latest.windows.url,
        versionLabel: '0.9.0-rc.1',
      });
    });
  });

  it('UpdateSettingsCard switches between Stable and Development (RC) channels and persists choice', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('channel=stable')) {
        return new Response(JSON.stringify({ channel: 'stable', hasRelease: false, latest: null }), { status: 200 });
      }
      return new Response(JSON.stringify(NEWER_RC_RELEASE), { status: 200 });
    });

    wrap(<UpdateSettingsCard />);

    fireEvent.click(screen.getByRole('button', { name: /Stable/i }));
    expect(localStorage.getItem(UPDATE_CHANNEL_STORAGE_KEY)).toBe('stable');
    await waitFor(() => {
      expect(screen.getByText(/No Stable release published yet/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Development \(RC\)/i }));
    expect(localStorage.getItem(UPDATE_CHANNEL_STORAGE_KEY)).toBe('development');
    await waitFor(() => {
      expect(screen.getByText(/Update available: v0.9.0-rc.1/i)).toBeInTheDocument();
    });
  });

  it('PublicBillPage strips trailing WhatsApp punctuation, renders bilingual 30-day tip, and triggers Print', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          invoice: {
            invoiceNo: 'DEMO-0105',
            invoiceType: 'SALE',
            billedAt: '2026-12-25T05:00:00.000Z',
            isGstInvoice: false,
            gstMode: 'INCLUSIVE',
            placeOfSupply: '09',
            billTheme: 'modern-blue',
            paperSize: 'A4',
            signMode: 'MANUAL',
            qrMode: 'HIDDEN',
            primaryColor: '#1D4ED8',
            subtotalPaise: 1000000,
            exchangeCreditPaise: 0,
            discountPaise: 0,
            taxableTotalPaise: 1000000,
            cgstPaise: 0,
            sgstPaise: 0,
            igstPaise: 0,
            grandTotalPaise: 1000000,
            paidTotalPaise: 1000000,
            balanceDuePaise: 0,
            udharDueDate: '',
            paymentStatus: 'PAID',
          },
          customer: { name: 'Karan', phone: '9876543210', address: 'Town', gstin: '' },
          items: [],
          payments: [],
          shop: {
            shopName: 'Demo Mobile',
            tagline: '',
            proprietorName: 'Owner',
            address: 'Main Road',
            phone: '9000000001',
            gstin: '',
            stateCode: '09',
            upiId: '',
            declarationText: '',
            logoUrl: null,
            signatureUrl: null,
          },
        }),
        { status: 200 },
      ),
    );
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    wrap(<PublicBillPage token="testtoken0000000000000.testsig000000000000000." />);
    await waitFor(() => {
      expect(screen.getAllByText(/DEMO-0105/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/30 दिनों/)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/public\/bill\/testtoken0000000000000\.testsig000000000000000$/),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: /Download \/ Print PDF/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    // Toggle between Mobile View and Print Sheet cleanly
    fireEvent.click(screen.getByRole('button', { name: /Mobile View/i }));
    expect(screen.getByText(/Verified Digital Bill/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /A4 Sheet/i }));
    expect(screen.queryByText(/Verified Digital Bill/i)).not.toBeInTheDocument();
  });
});
