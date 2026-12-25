// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {
  buildPublicBillUrl,
  getPublicWebOrigin,
  isSafeExternalUrl,
  openExternalUrl,
  shareToWhatsApp,
  triggerNativeOrWebPrint,
} from '../lib/externalShare';
import { resolveApiBase } from '../lib/api';
import { ThemeProvider, THEME_STORAGE_KEY, useTheme } from '../lib/theme';
import { InvoiceDocument } from '../components/InvoiceDocument';
import type { InvoiceFullDTO } from '../lib/api';

const ThemeHarness: React.FC = () => {
  const { mode, resolvedTheme, setMode, toggleQuickTheme } = useTheme();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="resolved">{resolvedTheme}</span>
      <button onClick={() => setMode('dark')}>Set Dark</button>
      <button onClick={() => setMode('light')}>Set Light</button>
      <button onClick={() => setMode('system')}>Set System</button>
      <button onClick={toggleQuickTheme}>Quick Toggle</button>
    </div>
  );
};

const SAMPLE_INVOICE: InvoiceFullDTO = {
  invoice: {
    id: 'inv-1',
    invoiceNo: 'DEMO-2026-0001',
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
    subtotalPaise: 1500000,
    exchangeCreditPaise: 0,
    discountPaise: 0,
    taxableTotalPaise: 1500000,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    grandTotalPaise: 1500000,
    paidTotalPaise: 1500000,
    balanceDuePaise: 0,
    udharDueDate: '',
    paymentStatus: 'PAID',
    publicShareToken: 'abcdefghijklmnopqrstuv.1234567890123456789012',
  },
  customer: { name: 'Test Buyer', phone: '9876543210', address: 'Test Town', gstin: '' },
  billedBy: { name: 'Demo Owner', role: 'OWNER' },
  items: [
    {
      itemKind: 'MOBILE',
      description: 'DemoPhone X 5G',
      hsnCode: '8517',
      qty: 1,
      unitRatePaise: 1500000,
      gstRatePercent: 18,
      taxablePaise: 1500000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      lineTotalPaise: 1500000,
    },
  ],
  payments: [{ method: 'CASH', amountPaise: 1500000 }],
  shop: {
    shopName: 'Demo Mobile Shop',
    tagline: 'Smart Choice',
    proprietorName: 'Demo Owner',
    address: 'Main Market, UP',
    phone: '9000000001',
    gstin: '',
    stateCode: '09',
    upiId: 'demo@upi',
    declarationText: 'Goods once sold will not be returned.',
    logoUrl: null,
    signatureUrl: null,
  },
};

describe('Cross-Platform Public Bill URL & WhatsApp Share Engine', () => {
  beforeEach(() => {
    cleanup();
    delete (window as unknown as Record<string, unknown>).AndroidNative;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it('never leaks Capacitor https://localhost or Tauri http://tauri.localhost in public bill links', () => {
    const liveWorker = 'https://demo-pos.example.workers.dev';
    expect(getPublicWebOrigin(liveWorker, 'https://localhost')).toBe(liveWorker);
    expect(getPublicWebOrigin(liveWorker, 'http://tauri.localhost')).toBe(liveWorker);
    expect(getPublicWebOrigin(liveWorker, 'https://tauri.localhost')).toBe(liveWorker);
    expect(getPublicWebOrigin(liveWorker, 'capacitor://localhost')).toBe(liveWorker);
    expect(getPublicWebOrigin(liveWorker, 'https://shop.customdomain.in')).toBe('https://shop.customdomain.in');

    const url = buildPublicBillUrl('tok123.sig456', liveWorker, 'https://localhost');
    expect(url).toBe('https://demo-pos.example.workers.dev/bill/tok123.sig456');
  });

  it('resolveApiBase NEVER allows a baked http://localhost:8787 dev URL to break live HTTPS web domains', () => {
    // Live HTTPS Cloudflare Worker SPA with accidental localhost dev env -> forced to same-origin ''!
    expect(
      resolveApiBase('http://localhost:8787', { protocol: 'https:', hostname: 'mobile-shop-pos-api.example.workers.dev' }),
    ).toBe('');
    // Android Capacitor wrapper (https://localhost) -> keeps configured remote worker URL!
    expect(
      resolveApiBase('https://mobile-shop-pos-api.example.workers.dev', { protocol: 'https:', hostname: 'localhost' }),
    ).toBe('https://mobile-shop-pos-api.example.workers.dev');
    // Windows Tauri wrapper (http://tauri.localhost) -> keeps configured remote worker URL!
    expect(
      resolveApiBase('https://mobile-shop-pos-api.example.workers.dev', { protocol: 'http:', hostname: 'tauri.localhost' }),
    ).toBe('https://mobile-shop-pos-api.example.workers.dev');
  });

  it('triggerNativeOrWebPrint uses AndroidNative.printDocument on APK and window.print on Web/Windows', () => {
    const printDocSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { printDocument: typeof printDocSpy } }).AndroidNative = {
      printDocument: printDocSpy,
    };
    expect(triggerNativeOrWebPrint('A1-INV-101', 'A5')).toBe('android-print');
    expect(printDocSpy).toHaveBeenCalledWith('A1-INV-101', 'A5');

    delete (window as unknown as Record<string, unknown>).AndroidNative;
    const winPrintSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    expect(triggerNativeOrWebPrint('A1-INV-101', 'A4')).toBe('web-print');
    expect(winPrintSpy).toHaveBeenCalledTimes(1);
  });

  it('strictly validates external URL protocols (blocks javascript: and file:)', () => {
    expect(isSafeExternalUrl('https://wa.me/919876543210?text=Hi')).toBe(true);
    expect(isSafeExternalUrl('whatsapp://send?phone=919876543210')).toBe(true);
    expect(isSafeExternalUrl('tel:+919876543210')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });

  it('opens WhatsApp via AndroidNative.openExternalUrl inside Android APK', async () => {
    const openSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { openExternalUrl: typeof openSpy } }).AndroidNative = {
      openExternalUrl: openSpy,
    };

    const res = await shareToWhatsApp('9876543210', 'Invoice #101');
    expect(res.ok).toBe(true);
    expect(res.method).toBe('android');
    expect(openSpy).toHaveBeenCalledWith('https://wa.me/919876543210?text=Invoice%20%23101');
  });

  it('opens WhatsApp via Tauri v2 plugin:opener|open_url inside Windows EXE', async () => {
    const invokeSpy = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invokeSpy } }).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
    };

    const res = await shareToWhatsApp('9876543210', 'Bill Ready');
    expect(res.ok).toBe(true);
    expect(res.method).toBe('tauri');
    expect(invokeSpy).toHaveBeenCalledWith('plugin:opener|open_url', {
      url: 'https://wa.me/919876543210?text=Bill%20Ready',
    });
  });

  it('opens WhatsApp via window.open on standard web and blocks unsafe schemes', async () => {
    const winOpen = vi.spyOn(window, 'open').mockReturnValue({} as Window);
    const res = await shareToWhatsApp('9876543210', 'Web Bill');
    expect(res.ok).toBe(true);
    expect(res.method).toBe('web');
    expect(winOpen).toHaveBeenCalled();

    const blocked = await openExternalUrl('javascript:alert(1)');
    expect(blocked.ok).toBe(false);
    expect(blocked.method).toBe('blocked');
  });
});

describe('Light / Night (Dark) / System Theme Engine & Print-White Bill Isolation', () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.head.innerHTML = '<meta name="theme-color" content="#f8fafc" />';
  });

  it('persists Light/Dark/System choice, toggles html.dark, updates meta theme-color & Android bridge', () => {
    const nativeDarkSpy = vi.fn();
    (window as unknown as { AndroidNative: { setDarkMode: typeof nativeDarkSpy } }).AndroidNative = {
      setDarkMode: nativeDarkSpy,
    };

    render(
      <ThemeProvider>
        <ThemeHarness />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('mode')).toHaveTextContent('system');

    fireEvent.click(screen.getByText('Set Dark'));
    expect(screen.getByTestId('mode')).toHaveTextContent('dark');
    expect(screen.getByTestId('resolved')).toHaveTextContent('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#090d16');
    expect(nativeDarkSpy).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByText('Quick Toggle'));
    expect(screen.getByTestId('resolved')).toHaveTextContent('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#f8fafc');
    expect(nativeDarkSpy).toHaveBeenCalledWith(false);
  });

  it('keeps InvoiceDocument print-white across all 4 themes even when Night Mode (html.dark) is active', () => {
    document.documentElement.classList.add('dark');

    const { rerender, container } = render(<InvoiceDocument data={SAMPLE_INVOICE} overrideTheme="modern-blue" />);
    const sheetA4 = container.querySelector('[data-paper-size="A4"]') as HTMLElement;
    expect(sheetA4).toBeTruthy();
    expect(sheetA4.className).toContain('text-slate-900');
    expect(sheetA4.style.backgroundColor).toBe('rgb(255, 255, 255)');

    rerender(<InvoiceDocument data={SAMPLE_INVOICE} overrideTheme="royal-gold" />);
    const goldSheet = container.querySelector('[data-paper-size="A4"]') as HTMLElement;
    expect(goldSheet.style.backgroundColor).toBe('rgb(255, 253, 247)');

    rerender(<InvoiceDocument data={SAMPLE_INVOICE} overrideTheme="compact-a5" />);
    const a5Sheet = container.querySelector('[data-paper-size="A5"]') as HTMLElement;
    expect(a5Sheet).toBeTruthy();
    expect(a5Sheet.className).toContain('invoice-sheet-a5');
  });
});
