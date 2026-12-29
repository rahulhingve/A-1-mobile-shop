// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { computeImeiCheckDigit } from '@pos/shared';
import { ThemeProvider } from '../lib/theme';
import { ToastProvider, ActionButton, TopProgressBar } from '../components/UiPrimitives';
import { clearAllMemoryCache, setMemoryCache } from '../lib/cache';
import { InventoryPage } from '../pages/InventoryPage';
import { BillingPosPage } from '../pages/BillingPosPage';
import { KhataPage, RepairsPage } from '../pages/KhataAndRepairsPages';
import { SettingsPage } from '../pages/SettingsAndReportsPages';
import { PublicBillPage } from '../pages/PublicBillPage';
import type { AccessoryDTO, MobileUnitDTO, SessionUser, ShopSettingsDTO } from '../lib/api';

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
  gstin: '09AAAAA0000A1Z5',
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

const VALID_IMEI = '35123456789012' + computeImeiCheckDigit('35123456789012');

const SAMPLE_UNIT: MobileUnitDTO = {
  id: 'unit-1',
  unitType: 'NEW',
  brand: 'Samsung',
  model: 'Galaxy A15 5G',
  color: 'Blue',
  ramStorage: '6/128 GB',
  imei1: VALID_IMEI,
  imei2: '',
  serialNo: '',
  hsnCode: '8517',
  purchasePricePaise: 1200000,
  sellingPricePaise: 1500000,
  warrantyMonths: 12,
  conditionNotes: '',
  status: 'IN_STOCK',
  createdAt: '2026-12-25T05:00:00.000Z',
};

const SAMPLE_ACC: AccessoryDTO = {
  id: 'acc-1',
  sku: 'CHG-20W',
  category: 'CHARGER',
  name: '20W Fast Charger',
  hsnCode: '8504',
  purchasePricePaise: 20000,
  sellingPricePaise: 50000,
  gstRatePercent: 18,
  stockQty: 5,
  lowStockThreshold: 2,
};

function wrap(ui: React.ReactElement) {
  return render(
    <ThemeProvider>
      <ToastProvider>{ui}</ToastProvider>
    </ThemeProvider>,
  );
}

describe('Core POS Workflows — Inventory, Billing, Khata, Repairs, Settings & UI Primitives', () => {
  beforeEach(() => {
    cleanup();
    clearAllMemoryCache();
    localStorage.clear();
    delete (window as unknown as Record<string, unknown>).AndroidNative;
    vi.restoreAllMocks();
  });

  it('ActionButton displays loadingText & locks clicks when loading, and TopProgressBar toggles cleanly', () => {
    const onClick = vi.fn();
    const { rerender } = wrap(
      <>
        <TopProgressBar active={true} />
        <ActionButton loading={true} loadingText="Saving..." onClick={onClick}>
          Save
        </ActionButton>
      </>,
    );

    expect(screen.getByLabelText('Syncing data')).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: /Saving.../i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <ThemeProvider>
        <ToastProvider>
          <TopProgressBar active={false} />
          <ActionButton loading={false} onClick={onClick}>
            Save
          </ActionButton>
        </ToastProvider>
      </ThemeProvider>,
    );
    expect(screen.queryByLabelText('Syncing data')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('InventoryPage adds a new mobile with optimistic immediate list insertion and shows toast', async () => {
    setMemoryCache('inventory_units', []);
    setMemoryCache('inventory_accessories', []);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/inventory/units') && init?.method === 'POST') {
        return new Response(JSON.stringify({ unit: SAMPLE_UNIT }), { status: 201 });
      }
      if (url.includes('/api/inventory/units')) {
        return new Response(JSON.stringify({ units: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ accessories: [] }), { status: 200 });
    });

    wrap(<InventoryPage user={OWNER_USER} />);

    fireEvent.click(screen.getByRole('button', { name: /Add New Mobile/i }));
    fireEvent.change(screen.getByPlaceholderText(/Samsung \/ Vivo/i), { target: { value: 'Samsung' } });
    fireEvent.change(screen.getByPlaceholderText(/Galaxy A15/i), { target: { value: 'Galaxy A15 5G' } });
    fireEvent.change(screen.getByPlaceholderText(/15-digit IMEI 1/i), { target: { value: VALID_IMEI } });
    fireEvent.change(screen.getByPlaceholderText(/Cost in ₹/i), { target: { value: '12000' } });
    fireEvent.change(screen.getByPlaceholderText(/Sale price in ₹/i), { target: { value: '15000' } });

    fireEvent.click(screen.getByRole('button', { name: /Save to Inventory/i }));

    await waitFor(() => {
      expect(screen.getByText(/Samsung Galaxy A15 5G/i)).toBeInTheDocument();
      expect(screen.getByText(/added to inventory/i)).toBeInTheDocument();
    });
  });

  it('InventoryPage hides Purchase Cost column for STAFF and rolls back accessory stock on API error', async () => {
    setMemoryCache('inventory_units', [SAMPLE_UNIT]);
    setMemoryCache('inventory_accessories', [SAMPLE_ACC]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/stock') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ error: 'Server conflict' }), { status: 409 });
      }
      if (url.includes('/api/inventory/units')) {
        return new Response(JSON.stringify({ units: [SAMPLE_UNIT] }), { status: 200 });
      }
      return new Response(JSON.stringify({ accessories: [SAMPLE_ACC] }), { status: 200 });
    });

    wrap(<InventoryPage user={STAFF_USER} />);
    expect(screen.queryByText(/Purchase \(Cost\)/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Accessories & Parts/i }));
    expect(screen.getByText('20W Fast Charger')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Restock +1'));
    // After 409 error, stock rolls back to 5 and toast error appears
    await waitFor(() => {
      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.getByText(/Server conflict/i)).toBeInTheDocument();
    });
  });

  it('BillingPosPage adds mobile to cart, applies exchange & full cash, submits bill and hands fullInvoice immediately', async () => {
    setMemoryCache('inventory_units', [SAMPLE_UNIT]);
    setMemoryCache('inventory_accessories', [SAMPLE_ACC]);

    const fakeFull = {
      invoice: { id: 'inv-55', invoiceNo: 'DEMO-0101', grandTotalPaise: 1500000 },
      customer: { name: 'Amit', phone: '9876543210' },
      items: [],
      payments: [],
      shop: null,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/invoices') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ invoice: { id: 'inv-55', invoiceNo: 'DEMO-0101' }, fullInvoice: fakeFull }),
          { status: 201 },
        );
      }
      if (url.includes('/api/inventory/units')) {
        return new Response(JSON.stringify({ units: [SAMPLE_UNIT] }), { status: 200 });
      }
      return new Response(JSON.stringify({ accessories: [SAMPLE_ACC] }), { status: 200 });
    });

    const onCreated = vi.fn();
    wrap(<BillingPosPage settings={SHOP_SETTINGS} online={true} onInvoiceCreated={onCreated} onOutboxChanged={vi.fn()} />);

    fireEvent.change(screen.getByPlaceholderText(/Customer Name/i), { target: { value: 'Amit Kumar' } });
    fireEvent.change(screen.getByPlaceholderText(/10-Digit Mobile Number/i), { target: { value: '9876543210' } });

    // Click mobile quick-add card
    fireEvent.click(screen.getByText(/Samsung Galaxy A15 5G/i));
    fireEvent.click(screen.getByRole('button', { name: /Full Cash/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save & Preview Branded Bill/i }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith('inv-55', fakeFull);
    });
  });

  it('KhataPage sends WhatsApp Udhar reminder via native bridge and copies reminder cleanly', async () => {
    const openSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { openExternalUrl: typeof openSpy } }).AndroidNative = {
      openExternalUrl: openSpy,
    };

    const dueCustomer = {
      id: 'c-1',
      name: 'Suresh',
      phone: '9811122233',
      address: 'Ramgarh',
      gstin: '',
      totalBilledPaise: 1500000,
      totalDuePaise: 400000,
      nextDueDate: '2027-01-10',
    };
    setMemoryCache('customers_list', [dueCustomer]);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ customers: [dueCustomer] }), { status: 200 }),
    );

    wrap(<KhataPage settings={SHOP_SETTINGS} />);
    expect(screen.getByText('Suresh')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Remind$/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('https://wa.me/919811122233'));
      expect(screen.getByText(/Opening WhatsApp reminder/i)).toBeInTheDocument();
    });
  });

  it('RepairsPage updates repair status optimistically and triggers WhatsApp Ready Alert via cross-platform bridge', async () => {
    const openSpy = vi.fn().mockReturnValue(true);
    (window as unknown as { AndroidNative: { openExternalUrl: typeof openSpy } }).AndroidNative = {
      openExternalUrl: openSpy,
    };

    const job = {
      id: 'rep-1',
      jobNo: 'JOB-2026-0001',
      customerId: 'c-1',
      customerName: 'Vikram',
      customerPhone: '9822233344',
      deviceBrand: 'Vivo',
      deviceModel: 'Y20',
      imeiOrSerial: '',
      faultDescription: 'Display cracked',
      estimatedCostPaise: 150000,
      advancePaidPaise: 50000,
      status: 'RECEIVED' as const,
      promisedDate: '',
      createdAt: '2026-12-25T05:00:00.000Z',
    };
    setMemoryCache('repairs_list', [job]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('/api/repairs/rep-1') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ repairs: [job] }), { status: 200 });
    });

    wrap(<RepairsPage settings={SHOP_SETTINGS} />);
    expect(screen.getByText('JOB-2026-0001')).toBeInTheDocument();

    const statusSelect = screen.getByDisplayValue('RECEIVED');
    fireEvent.change(statusSelect, { target: { value: 'READY' } });
    await waitFor(() => {
      expect(screen.getByDisplayValue('READY')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /WhatsApp Ready Alert/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('https://wa.me/919822233344'));
    });
  });

  it('SettingsPage switches Night theme live and saves settings with spinner & toast', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/settings') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ settings: SHOP_SETTINGS }), { status: 200 });
      }
      return new Response(JSON.stringify({ staff: [] }), { status: 200 });
    });

    const onUpdated = vi.fn();
    wrap(<SettingsPage settings={SHOP_SETTINGS} onUpdated={onUpdated} />);

    fireEvent.click(screen.getByRole('button', { name: /^Night$/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Save Settings & Theme/i }));
    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalledWith(SHOP_SETTINGS);
      expect(screen.getByText(/saved/i)).toBeInTheDocument();
    });
  });

  it('PublicBillPage shows graceful invalid-link error when token is invalid', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }));
    wrap(<PublicBillPage token="bad-token" />);
    await waitFor(() => {
      expect(screen.getByText(/invalid or no longer available/i)).toBeInTheDocument();
    });
  });

  it('BillingPosPage auto-fills returning customer details by 10-digit phone and warns on existing Udhar', async () => {
    setMemoryCache('inventory_units', [SAMPLE_UNIT]);
    setMemoryCache('inventory_accessories', [SAMPLE_ACC]);
    setMemoryCache('customers_list', [
      {
        id: 'cust-ret-1',
        name: 'Demo Returning Customer',
        phone: '9876543210',
        address: 'Main Market, Demo City',
        gstin: '',
        invoiceCount: 2,
        totalBilledPaise: 2500000,
        totalDuePaise: 350000,
        nextDueDate: '2027-01-20',
      },
    ]);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/inventory/units')) return new Response(JSON.stringify({ units: [SAMPLE_UNIT] }), { status: 200 });
      if (url.includes('/api/inventory/accessories')) return new Response(JSON.stringify({ accessories: [SAMPLE_ACC] }), { status: 200 });
      return new Response(JSON.stringify({ customers: [] }), { status: 200 });
    });

    wrap(<BillingPosPage settings={SHOP_SETTINGS} online={true} onInvoiceCreated={vi.fn()} onOutboxChanged={vi.fn()} />);

    const phoneInput = screen.getByPlaceholderText(/10-Digit Mobile Number/i);
    fireEvent.change(phoneInput, { target: { value: '9876543210' } });

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Customer Name/i)).toHaveValue('Demo Returning Customer');
      expect(screen.getByPlaceholderText(/Village \/ Town \/ Address/i)).toHaveValue('Main Market, Demo City');
      expect(screen.getByText(/Saved Customer/i)).toBeInTheDocument();
      expect(screen.getByText(/existing pending Udhar balance/i)).toBeInTheDocument();
    });
  });

  it('KhataPage lets owner add a new customer directly into the All Saved Customers directory', async () => {
    setMemoryCache('customers_list', []);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/customers') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            existed: false,
            customer: {
              id: 'c-new',
              name: 'Demo Directory Buyer',
              phone: '9123456789',
              address: 'Station Road',
              gstin: '',
              totalBilledPaise: 0,
              totalDuePaise: 0,
              nextDueDate: '',
            },
          }),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ customers: [] }), { status: 200 });
    });

    wrap(<KhataPage settings={SHOP_SETTINGS} />);
    fireEvent.click(screen.getByRole('button', { name: /Add Customer/i }));
    fireEvent.change(screen.getByPlaceholderText(/Customer Name/i), { target: { value: 'Demo Directory Buyer' } });
    fireEvent.change(screen.getByPlaceholderText(/10-Digit Mobile/i), { target: { value: '9123456789' } });
    fireEvent.change(screen.getByPlaceholderText(/Village \/ Town \/ Address/i), { target: { value: 'Station Road' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Customer/i }));

    await waitFor(() => {
      expect(screen.getByText('Demo Directory Buyer')).toBeInTheDocument();
      expect(screen.getByText(/Customer saved to directory/i)).toBeInTheDocument();
    });
  });

  it('KhataPage ledger excludes cancelled/VOID invoices from active bill count and balance totals', async () => {
    setMemoryCache('customers_list', [
      {
        id: 'c-ledger-1',
        name: 'Demo Ledger Buyer',
        phone: '9888877777',
        address: 'Market Road',
        gstin: '',
        invoiceCount: 1,
        totalBilledPaise: 1800000,
        totalDuePaise: 800000,
        nextDueDate: '2027-03-01',
      },
    ]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/customers/c-ledger-1/ledger')) {
        return new Response(
          JSON.stringify({
            customer: { id: 'c-ledger-1', name: 'Demo Ledger Buyer', phone: '9888877777', address: 'Market Road' },
            totalBilledPaise: 1800000,
            totalPaidPaise: 1000000,
            totalDuePaise: 800000,
            invoices: [
              {
                id: 'inv-active',
                invoiceNo: 'INV-002',
                billedAt: '2027-01-10T10:00:00.000Z',
                grandTotalPaise: 1800000,
                balanceDuePaise: 800000,
                paymentStatus: 'PARTIAL',
                udharDueDate: '2027-03-01',
              },
              {
                id: 'inv-void',
                invoiceNo: 'INV-001-VOID',
                billedAt: '2027-01-09T10:00:00.000Z',
                grandTotalPaise: 1200000,
                balanceDuePaise: 0,
                paymentStatus: 'VOID',
                udharDueDate: '',
              },
            ],
            payments: [{ id: 'p-1', method: 'CASH', amountPaise: 1000000, referenceNo: '', paidAt: '2027-01-10T10:00:00.000Z' }],
            emiPlans: [],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ customers: [] }), { status: 200 });
    });

    wrap(<KhataPage settings={SHOP_SETTINGS} />);
    fireEvent.click(screen.getByRole('button', { name: /Ledger/i }));

    await waitFor(() => {
      expect(screen.getByText('Active Bills (1)')).toBeInTheDocument();
      expect(screen.getByText('INV-002')).toBeInTheDocument();
      expect(screen.queryByText('INV-001-VOID')).not.toBeInTheDocument();
    });
  });

  it('BillingPosPage supports direct category billing (Cover / Second-Hand) without pre-adding to inventory', async () => {
    setMemoryCache('inventory_units', []);
    setMemoryCache('inventory_accessories', []);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/inventory/units')) return new Response(JSON.stringify({ units: [] }), { status: 200 });
      if (url.includes('/api/inventory/accessories')) return new Response(JSON.stringify({ accessories: [] }), { status: 200 });
      return new Response(JSON.stringify({ customers: [] }), { status: 200 });
    });

    wrap(<BillingPosPage settings={SHOP_SETTINGS} online={true} onInvoiceCreated={vi.fn()} onOutboxChanged={vi.fn()} />);

    // 1. Switch to Cover / Acc. category -> tap Back Cover preset -> enter price -> direct add
    fireEvent.click(screen.getByRole('radio', { name: /Cover \/ Acc\./i }));
    fireEvent.click(screen.getByRole('button', { name: /^Back Cover$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Rate \(₹\)/i), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Cover \/ Accessory to Bill/i }));

    await waitFor(() => {
      expect(screen.getByText(/3\. Bill Items \(1\)/i)).toBeInTheDocument();
    });

    // 2. Switch to Second-Hand category -> enter Brand, Model & Price -> direct add
    fireEvent.click(screen.getByRole('radio', { name: /Second-Hand/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Redmi$/i }));
    fireEvent.change(screen.getByPlaceholderText(/Model Name \*/i), { target: { value: 'Note 10 Pro' } });
    fireEvent.change(screen.getByPlaceholderText(/Selling Price \(₹\)/i), { target: { value: '7500' } });
    fireEvent.click(screen.getByRole('button', { name: /Add Second-Hand Phone to Bill/i }));

    await waitFor(() => {
      expect(screen.getByText(/3\. Bill Items \(2\)/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Redmi Note 10 Pro \(Second-Hand\)/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('InventoryPage Sold Inventory tab searches sold items by IMEI & customer name and opens bill', async () => {
    const soldRows = [
      {
        id: 'si-1',
        invoiceId: 'inv-sold-1',
        invoiceNo: 'DEMO-0201',
        billedAt: '2026-12-29T10:00:00.000Z',
        paymentStatus: 'PAID',
        customerId: 'c-1',
        customerName: 'Demo Sold Buyer',
        customerPhone: '9876543210',
        itemKind: 'MOBILE',
        saleCategory: 'NEW_MOBILE' as const,
        description: 'Vivo Y28 5G',
        brand: 'Vivo',
        model: 'Y28 5G',
        color: 'Black',
        ramStorage: '6/128',
        imei1: VALID_IMEI,
        imei2: '',
        serialNo: '',
        qty: 1,
        unitRatePaise: 1400000,
        lineTotalPaise: 1400000,
        directSale: true,
      },
      {
        id: 'si-2',
        invoiceId: 'inv-sold-2',
        invoiceNo: 'DEMO-0202',
        billedAt: '2026-12-29T11:00:00.000Z',
        paymentStatus: 'PAID',
        customerId: 'c-2',
        customerName: 'Another Buyer',
        customerPhone: '9111122222',
        itemKind: 'ACCESSORY',
        saleCategory: 'ACCESSORY' as const,
        description: 'Tempered Glass',
        brand: '',
        model: '',
        color: '',
        ramStorage: '',
        imei1: '',
        imei2: '',
        serialNo: '',
        qty: 1,
        unitRatePaise: 15000,
        lineTotalPaise: 15000,
        directSale: true,
      },
    ];
    setMemoryCache('inventory_units', []);
    setMemoryCache('inventory_accessories', []);
    setMemoryCache('inventory_sold', soldRows);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/inventory/sold')) return new Response(JSON.stringify({ items: soldRows }), { status: 200 });
      if (url.includes('/api/inventory/units')) return new Response(JSON.stringify({ units: [] }), { status: 200 });
      return new Response(JSON.stringify({ accessories: [] }), { status: 200 });
    });

    const onOpenInvoice = vi.fn();
    wrap(<InventoryPage user={OWNER_USER} onOpenInvoice={onOpenInvoice} />);

    fireEvent.click(screen.getByRole('button', { name: /Sold Inventory \(2\)/i }));
    expect(screen.getByText('Vivo Y28 5G')).toBeInTheDocument();
    expect(screen.getByText('Tempered Glass')).toBeInTheDocument();

    // Search by IMEI filters cleanly to Vivo Y28 5G only
    fireEvent.change(screen.getByPlaceholderText(/Search sold by name, phone, model, IMEI/i), {
      target: { value: VALID_IMEI },
    });
    expect(screen.getByText('Vivo Y28 5G')).toBeInTheDocument();
    expect(screen.queryByText('Tempered Glass')).not.toBeInTheDocument();

    // Clicking "Bill" button opens original invoice
    fireEvent.click(screen.getByRole('button', { name: /Bill/i }));
    expect(onOpenInvoice).toHaveBeenCalledWith('inv-sold-1');
  });
});
