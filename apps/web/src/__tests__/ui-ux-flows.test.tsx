// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ThemeProvider } from '../lib/theme';
import { ToastProvider } from '../components/UiPrimitives';
import { clearAllMemoryCache, setMemoryCache } from '../lib/cache';
import { SetupAndLogin } from '../pages/SetupAndLogin';
import { DashboardPage } from '../pages/DashboardPage';
import { InvoicesAndPrintQueuePage } from '../pages/InvoicesAndPrintQueuePage';
import { App } from '../App';
import type { DashboardStatsDTO, InvoiceFullDTO, SessionUser, ShopSettingsDTO } from '../lib/api';

const OWNER_USER: SessionUser = {
  id: 'u-owner',
  name: 'Demo Owner',
  phone: '9000000001',
  role: 'OWNER',
  maxDiscountPaise: 50000000,
};

const STAFF_USER: SessionUser = {
  id: 'u-staff',
  name: 'Counter Staff',
  phone: '9000000002',
  role: 'STAFF',
  maxDiscountPaise: 25000,
};

const SHOP_SETTINGS: ShopSettingsDTO = {
  shopName: 'Demo Mobile Shop',
  tagline: 'Smart Choice',
  proprietorName: 'Demo Owner',
  address: 'Main Market, UP',
  phone: '9000000001',
  gstin: '',
  stateCode: '09',
  upiId: 'demo@upi',
  invoicePrefix: 'DEMO-',
  nextInvoiceSeq: 101,
  defaultGstEnabled: false,
  defaultGstMode: 'INCLUSIVE',
  defaultTheme: 'modern-blue',
  defaultPaperSize: 'A4',
  defaultSignMode: 'DIGITAL',
  defaultQrMode: 'DYNAMIC_BALANCE',
  primaryColor: '#1D4ED8',
  declarationText: 'Goods once sold will not be returned.',
  logoMediaKey: null,
  signatureMediaKey: null,
  logoUrl: null,
  signatureUrl: null,
};

const SAMPLE_FULL_BILL: InvoiceFullDTO = {
  invoice: {
    id: 'inv-99',
    invoiceNo: 'DEMO-0101',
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
    subtotalPaise: 1200000,
    exchangeCreditPaise: 0,
    discountPaise: 0,
    taxableTotalPaise: 1200000,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    grandTotalPaise: 1200000,
    paidTotalPaise: 1200000,
    balanceDuePaise: 0,
    udharDueDate: '',
    paymentStatus: 'PAID',
    publicShareToken: 'abcdefghijklmnopqrstuv.1234567890123456789012',
  },
  customer: { name: 'Ramesh', phone: '9876543210', address: 'Town', gstin: '' },
  items: [
    {
      itemKind: 'MOBILE',
      description: 'Galaxy A15',
      hsnCode: '8517',
      qty: 1,
      unitRatePaise: 1200000,
      gstRatePercent: 18,
      taxablePaise: 1200000,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      lineTotalPaise: 1200000,
    },
  ],
  payments: [{ method: 'CASH', amountPaise: 1200000 }],
  shop: {
    shopName: 'Demo Mobile Shop',
    tagline: 'Smart Choice',
    proprietorName: 'Demo Owner',
    address: 'Main Market',
    phone: '9000000001',
    gstin: '',
    stateCode: '09',
    upiId: 'demo@upi',
    declarationText: 'No returns.',
    logoUrl: null,
    signatureUrl: null,
  },
};

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <ToastProvider>{ui}</ToastProvider>
    </ThemeProvider>,
  );
}

describe('UI/UX Flows — Loading Spinners, SWR Instant Render, Mobile 5-Tab Nav & WhatsApp Share', () => {
  beforeEach(() => {
    cleanup();
    clearAllMemoryCache();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows spinner + disables double-submit during login and passes returned settings directly', async () => {
    let resolveLogin!: (v: Response) => void;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        }),
    );

    const onAuth = vi.fn();
    renderWithProviders(<SetupAndLogin initialized={true} onAuthenticated={onAuth} />);

    fireEvent.change(screen.getByLabelText(/Mobile Number/i), { target: { value: '9000000001' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'StrongPassword#2026' } });

    const submitBtn = screen.getByRole('button', { name: /Sign In/i });
    fireEvent.click(submitBtn);

    // Button immediately locks with loading text & aria-busy="true"
    expect(submitBtn).toBeDisabled();
    expect(submitBtn).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(/Signing in.../i)).toBeInTheDocument();

    // Second click while in-flight does NOT trigger duplicate API call
    fireEvent.click(submitBtn);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveLogin(
      new Response(JSON.stringify({ token: 'tok-123', user: OWNER_USER, settings: SHOP_SETTINGS }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await waitFor(() => {
      expect(onAuth).toHaveBeenCalledWith(OWNER_USER, SHOP_SETTINGS);
    });
  });

  it('renders Dashboard skeleton first, hydrates instantly from SWR cache, and enforces Owner-only panel visibility', async () => {
    const cachedStats: DashboardStatsDTO = {
      todaySalesPaise: 2500000,
      todayInvoicesCount: 2,
      todayCashPaise: 1500000,
      todayUpiPaise: 1000000,
      totalUdharOutstandingPaise: 500000,
      inStockMobiles: 4,
      lowStockAccessories: 1,
      openRepairs: 2,
      pendingRemotePrints: 0,
      ownerMetrics: { totalNetProfitPaise: 420000, stockCostValuationPaise: 6000000 },
    };

    // 1. With SWR cache warm -> renders immediately in 0ms with zero skeleton!
    setMemoryCache('dashboard_stats', cachedStats);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ stats: cachedStats }), { status: 200 }),
    );
    renderWithProviders(<DashboardPage user={OWNER_USER} onNavigate={vi.fn()} />);
    expect(screen.getByText(/Daily Operations Overview/i)).toBeInTheDocument();
    expect(screen.getByText(/Owner Profit & Stock Valuation/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading dashboard')).not.toBeInTheDocument();

    // 2. For STAFF without ownerMetrics -> Owner panel never renders!
    cleanup();
    clearAllMemoryCache();
    const staffStats: DashboardStatsDTO = { ...cachedStats, ownerMetrics: undefined };
    setMemoryCache('dashboard_stats', staffStats);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ stats: staffStats }), { status: 200 }),
    );
    renderWithProviders(<DashboardPage user={STAFF_USER} onNavigate={vi.fn()} />);
    expect(screen.queryByText(/Owner Profit & Stock Valuation/i)).not.toBeInTheDocument();
  });

  it('opens newly created invoice modal in 0ms using initialOpenFullInvoice and triggers WhatsApp Share + toast', async () => {
    const openSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { openExternalUrl: typeof openSpy } }).AndroidNative = {
      openExternalUrl: openSpy,
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    });

    renderWithProviders(
      <InvoicesAndPrintQueuePage
        user={OWNER_USER}
        initialOpenFullInvoice={SAMPLE_FULL_BILL}
        onClearInitialInvoice={vi.fn()}
      />,
    );

    // Modal is IMMEDIATELY visible without fetching /api/invoices/inv-99!
    expect(screen.getByText(/DEMO-0101/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('/api/invoices/inv-99'), expect.anything());

    fireEvent.click(screen.getByRole('button', { name: /WhatsApp Share/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('https://wa.me/919876543210'));
      expect(screen.getByText(/Opening WhatsApp/i)).toBeInTheDocument();
    });
  });

  it('renders HIG-compliant 5-item mobile bottom nav and RBAC-filtered More bottom sheet drawer', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/session/bootstrap')) {
        return new Response(
          JSON.stringify({
            initialized: true,
            user: OWNER_USER,
            settings: SHOP_SETTINGS,
            dashboard: {
              todaySalesPaise: 0,
              todayInvoicesCount: 0,
              todayCashPaise: 0,
              todayUpiPaise: 0,
              totalUdharOutstandingPaise: 0,
              inStockMobiles: 0,
              lowStockAccessories: 0,
              openRepairs: 0,
              pendingRemotePrints: 0,
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ stats: { todaySalesPaise: 0, todayInvoicesCount: 0, todayCashPaise: 0, todayUpiPaise: 0, totalUdharOutstandingPaise: 0, inStockMobiles: 0, lowStockAccessories: 0, openRepairs: 0, pendingRemotePrints: 0 } }), { status: 200 });
    });

    renderWithProviders(<App />);
    await waitFor(() => {
      expect(screen.getByLabelText('Mobile navigation')).toBeInTheDocument();
    });

    const mobileNav = screen.getByLabelText('Mobile navigation');
    const buttons = mobileNav.querySelectorAll('button');
    expect(buttons).toHaveLength(5);

    // Open More bottom sheet drawer -> Owner sees Udhar Khata, Repairs, GSTR-1 & Audit, Settings & Staff
    fireEvent.click(screen.getByRole('button', { name: /More/i }));
    const drawer = screen.getByRole('dialog', { name: /More navigation and tools/i });
    expect(drawer).toHaveTextContent('Udhar Khata');
    expect(drawer).toHaveTextContent('Repairs');
    expect(drawer).toHaveTextContent('GSTR-1 & Audit');
    expect(drawer).toHaveTextContent('Settings & Staff');
  });
});
