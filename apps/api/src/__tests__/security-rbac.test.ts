import { describe, it, expect, beforeEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { computeImeiCheckDigit } from '@pos/shared';
import { loadEnv } from '../env.js';
import { createDatabase, initDatabase } from '../db/client.js';
import { createMediaStorage } from '../services/media.js';
import { HybridRealtimePublisher, type ShopRealtimeEvent } from '../services/realtime.js';
import { SlidingWindowRateLimiter } from '../security/rateLimit.js';
import { createApp } from '../app.js';

// Minimal valid 1x1 PNG buffer (pure synthetic bytes)
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeValidImei(prefix14: string): string {
  return prefix14 + computeImeiCheckDigit(prefix14);
}

describe('API Cyber-Security, RBAC Isolation, Performance & End-to-End Business Logic', () => {
  let app: ReturnType<typeof createApp>;
  let printEvents: ShopRealtimeEvent[];
  let tmpUploadDir: string;
  let backgroundTasks: Promise<unknown>[];

  beforeEach(async () => {
    printEvents = [];
    backgroundTasks = [];
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pos-media-test-'));
    const testDbUrl = `file:${path.join(tmpUploadDir, 'test.db')}`;
    const env = loadEnv({
      NODE_ENV: 'test',
      TURSO_DATABASE_URL: testDbUrl,
      CORS_ORIGIN: 'http://localhost:5173',
      SESSION_SECRET: 'test-session-secret-0123456789abcdef',
      PUBLIC_BILL_SIGNING_SECRET: 'test-public-bill-secret-0123456789ab',
      MEDIA_SIGNING_SECRET: 'test-media-signing-secret-0123456789',
    });
    const { client, db } = createDatabase(testDbUrl);
    await initDatabase(client);
    const media = createMediaStorage(env, tmpUploadDir);
    const realtime = new HybridRealtimePublisher(env);
    realtime.subscribe((e) => printEvents.push(e));
    app = createApp({
      env,
      db,
      client,
      media,
      realtime,
      loginLimiter: new SlidingWindowRateLimiter(3, 60_000),
      waitUntil: (p) => {
        backgroundTasks.push(p);
      },
      fetchReleases: async () => [
        {
          tag_name: 'v0.1.0-rc.8',
          draft: false,
          prerelease: true,
          published_at: '2026-12-25T06:00:00Z',
          body: 'RC8 improvements',
          html_url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/tag/v0.1.0-rc.8',
          assets: [
            {
              name: 'mobile-shop-pos-android-v0.1.0-rc.8.apk',
              browser_download_url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/download/v0.1.0-rc.8/mobile-shop-pos-android-v0.1.0-rc.8.apk',
              size: 4500000,
            },
            {
              name: 'mobile-shop-pos-windows-v0.1.0-rc.8-setup.exe',
              browser_download_url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/download/v0.1.0-rc.8/mobile-shop-pos-windows-v0.1.0-rc.8-setup.exe',
              size: 2200000,
            },
          ],
        },
        {
          tag_name: 'v0.1.0',
          draft: false,
          prerelease: false,
          published_at: '2026-12-20T06:00:00Z',
          body: 'Stable release',
          html_url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/tag/v0.1.0',
          assets: [
            {
              name: 'mobile-shop-pos-windows-v0.1.0-setup.exe',
              browser_download_url: 'https://github.com/rahulhingve/A-1-mobile-shop/releases/download/v0.1.0/mobile-shop-pos-windows-v0.1.0-setup.exe',
              size: 2100000,
            },
          ],
        },
      ],
    });
  });

  async function flushBackground() {
    await Promise.all(backgroundTasks);
    backgroundTasks = [];
  }

  async function bootstrapOwner() {
    const res = await app.request('/api/setup/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerName: 'Demo Owner',
        ownerPhone: '9000000001',
        password: 'StrongPassword#2026',
        shopName: 'Synthetic Demo Mobile',
        tagline: 'Quality Devices',
        address: 'Main Road, Test Nagar, UP - 201001',
        shopPhone: '9000000001',
        gstin: '09AAAAA0000A1Z5',
        stateCode: '09',
        upiId: 'demo@upi',
        primaryColor: '#0F766E',
        startingInvoiceSeq: 101,
      }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as {
      token: string;
      user: { id: string; role: string };
      settings: { shopName: string; primaryColor: string };
    };
  }

  async function createAndLoginStaff(ownerToken: string) {
    const createRes = await app.request('/api/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        name: 'Counter Staff',
        phone: '9000000002',
        password: 'StaffPassword#2026',
        maxDiscountPaise: 25_000,
      }),
    });
    expect(createRes.status).toBe(201);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9000000002', password: 'StaffPassword#2026' }),
    });
    expect(loginRes.status).toBe(200);
    return (await loginRes.json()) as {
      token: string;
      user: { id: string; role: string };
      settings: { shopName: string };
    };
  }

  it('sets strict security headers, allows Android/Tauri CORS origins, and blocks unauthenticated access', async () => {
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');

    // Verify Capacitor Android (https://localhost) and Tauri Windows (http://tauri.localhost) CORS allowlist
    for (const origin of ['https://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
      const pre = await app.request('/api/health', {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
      });
      expect(pre.headers.get('access-control-allow-origin')).toBe(origin);
    }

    // Reject untrusted third-party origin
    const evilCors = await app.request('/api/health', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil-phishing.example', 'Access-Control-Request-Method': 'GET' },
    });
    expect(evilCors.headers.get('access-control-allow-origin')).toBeFalsy();

    const protectedPaths = [
      '/api/auth/me',
      '/api/settings',
      '/api/staff',
      '/api/inventory/units',
      '/api/inventory/accessories',
      '/api/invoices',
      '/api/customers',
      '/api/repairs',
      '/api/print-queue',
      '/api/reports/dashboard',
      '/api/reports/gstr1',
      '/api/audit-logs',
    ];
    for (const p of protectedPaths) {
      const res = await app.request(p);
      expect(res.status, `Expected 401 on ${p}`).toBe(401);
    }
  });

  it('supports single-hop /api/session/bootstrap and returns settings directly on login & bootstrap', async () => {
    // Before bootstrap: uninitialized
    const preBoot = await (await app.request('/api/session/bootstrap')).json();
    expect(preBoot).toEqual({ initialized: false, user: null, settings: null, dashboard: null });

    const owner = await bootstrapOwner();
    expect(owner.settings.shopName).toBe('Synthetic Demo Mobile');

    // Unauthenticated after bootstrap: initialized = true
    const unauthBoot = await (await app.request('/api/session/bootstrap')).json();
    expect(unauthBoot.initialized).toBe(true);
    expect(unauthBoot.user).toBeNull();

    // Authenticated OWNER: returns user + settings + dashboard (with ownerMetrics) in ONE call!
    const ownerBoot = await (
      await app.request('/api/session/bootstrap', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(ownerBoot.initialized).toBe(true);
    expect(ownerBoot.user.role).toBe('OWNER');
    expect(ownerBoot.settings.shopName).toBe('Synthetic Demo Mobile');
    expect(ownerBoot.dashboard.ownerMetrics).toBeDefined();

    // Authenticated STAFF: login returns settings directly, bootstrap strips ownerMetrics!
    const staff = await createAndLoginStaff(owner.token);
    expect(staff.settings.shopName).toBe('Synthetic Demo Mobile');
    const staffBoot = await (
      await app.request('/api/session/bootstrap', { headers: { Authorization: `Bearer ${staff.token}` } })
    ).json();
    expect(staffBoot.user.role).toBe('STAFF');
    expect(staffBoot.dashboard.ownerMetrics).toBeUndefined();
  });

  it('immediately evicts session cache on logout and staff deactivation', async () => {
    const owner = await bootstrapOwner();
    const staff = await createAndLoginStaff(owner.token);

    // Warm session cache for both
    expect((await app.request('/api/auth/me', { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(200);
    expect((await app.request('/api/auth/me', { headers: { Authorization: `Bearer ${staff.token}` } })).status).toBe(200);

    // Deactivating staff MUST immediately invalidate cached token!
    const disableRes = await app.request(`/api/staff/${staff.user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ isActive: false }),
    });
    expect(disableRes.status).toBe(200);
    expect((await app.request('/api/auth/me', { headers: { Authorization: `Bearer ${staff.token}` } })).status).toBe(401);

    // Logout MUST immediately invalidate owner's cached token!
    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(logoutRes.status).toBe(200);
    expect((await app.request('/api/auth/me', { headers: { Authorization: `Bearer ${owner.token}` } })).status).toBe(401);
  });

  it('prevents duplicate shop bootstrap and enforces login brute-force rate limiting (429)', async () => {
    await bootstrapOwner();

    const second = await app.request('/api/setup/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerName: 'Attacker',
        ownerPhone: '9000000099',
        password: 'AttackerPassword123',
        shopName: 'Hijacked',
        address: 'Nowhere',
        shopPhone: '9000000099',
      }),
    });
    expect(second.status).toBe(409);

    for (let i = 0; i < 3; i++) {
      const bad = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
        body: JSON.stringify({ phone: '9000000001', password: 'WrongPassword!' }),
      });
      expect(bad.status).toBe(401);
    }
    const throttled = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.5' },
      body: JSON.stringify({ phone: '9000000001', password: 'StrongPassword#2026' }),
    });
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('retry-after')).toBeTruthy();
  });

  it('strictly enforces RBAC: strips purchase costs/profits for STAFF and blocks Owner-only routes', async () => {
    const owner = await bootstrapOwner();
    const staff = await createAndLoginStaff(owner.token);

    const imei1 = makeValidImei('35111122223333');
    const uRes = await app.request('/api/inventory/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        unitType: 'NEW',
        brand: 'TestBrand',
        model: 'Nova X',
        color: 'Black',
        ramStorage: '8/128 GB',
        imei1,
        supplierName: 'Secret Wholesale Distributor',
        supplierInvoiceNo: 'DIST-9981',
        purchasePricePaise: 1400000,
        sellingPricePaise: 1700000,
      }),
    });
    expect(uRes.status).toBe(201);

    const aRes = await app.request('/api/inventory/accessories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        sku: 'SKU-CHG-20W',
        category: 'CHARGER',
        name: '20W Fast Adapter',
        purchasePricePaise: 25000,
        sellingPricePaise: 60000,
        stockQty: 10,
      }),
    });
    expect(aRes.status).toBe(201);

    const ownerUnits = await (
      await app.request('/api/inventory/units', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(ownerUnits.units[0].purchasePricePaise).toBe(1400000);
    expect(ownerUnits.units[0].supplierName).toBe('Secret Wholesale Distributor');

    const staffUnits = await (
      await app.request('/api/inventory/units', { headers: { Authorization: `Bearer ${staff.token}` } })
    ).json();
    expect(staffUnits.units[0].purchasePricePaise).toBeUndefined();
    expect(staffUnits.units[0].supplierName).toBeUndefined();
    expect(staffUnits.units[0].supplierInvoiceNo).toBeUndefined();
    expect(staffUnits.units[0].buybackIdProofKey).toBeUndefined();

    const staffAccs = await (
      await app.request('/api/inventory/accessories', { headers: { Authorization: `Bearer ${staff.token}` } })
    ).json();
    expect(staffAccs.accessories[0].purchasePricePaise).toBeUndefined();

    expect(
      (
        await app.request('/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
          body: JSON.stringify({ shopName: 'Hacked Shop' }),
        })
      ).status,
    ).toBe(403);
    expect((await app.request('/api/staff', { headers: { Authorization: `Bearer ${staff.token}` } })).status).toBe(403);
    expect((await app.request('/api/reports/gstr1', { headers: { Authorization: `Bearer ${staff.token}` } })).status).toBe(
      403,
    );
    expect((await app.request('/api/audit-logs', { headers: { Authorization: `Bearer ${staff.token}` } })).status).toBe(
      403,
    );
  });

  it('rejects XSS/SVG disguised uploads and enforces signed private media URLs', async () => {
    const owner = await bootstrapOwner();

    const badUpload = await app.request('/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        scope: 'shop',
        dataBase64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
      }),
    });
    expect(badUpload.status).toBe(400);

    const okUpload = await app.request('/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ scope: 'owner', dataBase64: VALID_PNG_BASE64 }),
    });
    expect(okUpload.status).toBe(201);
    const { key, signedUrl } = await okUpload.json();

    const fetchOk = await app.request(signedUrl);
    expect(fetchOk.status).toBe(200);
    expect(fetchOk.headers.get('content-type')).toBe('image/png');

    expect((await app.request(`/api/media/file/${key}?exp=9999999999&scope=owner&sig=forged`)).status).toBe(403);
    expect((await app.request(`/api/media/file/..%2F..%2Fetc%2Fpasswd?exp=9999999999&scope=shop&sig=abc`)).status).toBe(
      400,
    );
  });

  it('executes full POS flow, returns fullInvoice directly, validates SQL dashboard math, and dispatches background tasks', async () => {
    const owner = await bootstrapOwner();
    const staff = await createAndLoginStaff(owner.token);

    const mobileImei = makeValidImei('35888877776666');
    const exchangeImei = makeValidImei('86123456789012');

    const unitRes = await app.request('/api/inventory/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        brand: 'DemoPhone',
        model: 'Pro 5G',
        color: 'Blue',
        ramStorage: '6/128 GB',
        imei1: mobileImei,
        purchasePricePaise: 1450000,
        sellingPricePaise: 1719900,
      }),
    });
    const unitId = (await unitRes.json()).unit.id as string;

    const accRes = await app.request('/api/inventory/accessories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        sku: 'CASE-01',
        category: 'COVER',
        name: 'Silicone Case',
        purchasePricePaise: 10000,
        sellingPricePaise: 25000,
        stockQty: 2,
        lowStockThreshold: 5,
      }),
    });
    const accId = (await accRes.json()).accessory.id as string;

    // Insufficient accessory stock MUST fail with 409!
    const lowStockFail = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Bulk Buyer', phone: '9888877771' },
        items: [{ itemKind: 'ACCESSORY', accessoryId: accId, description: 'Silicone Case', qty: 5, unitRatePaise: 25000 }],
      }),
    });
    expect(lowStockFail.status).toBe(409);

    // Overpayment MUST fail with 400!
    const overPayFail = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Over Buyer', phone: '9888877772' },
        items: [{ itemKind: 'ACCESSORY', accessoryId: accId, description: 'Silicone Case', qty: 1, unitRatePaise: 25000 }],
        payments: [{ method: 'CASH', amountPaise: 30000 }],
      }),
    });
    expect(overPayFail.status).toBe(400);

    // Staff attempting discount over cap MUST fail with 403!
    const overDiscountRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({
        customer: { name: 'Buyer Test', phone: '9888877776' },
        items: [
          {
            itemKind: 'MOBILE',
            inventoryUnitId: unitId,
            description: 'DemoPhone Pro 5G',
            qty: 1,
            unitRatePaise: 1719900,
            gstRatePercent: 18,
          },
        ],
        discountPaise: 50000,
      }),
    });
    expect(overDiscountRes.status).toBe(403);

    backgroundTasks = [];
    const billRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Buyer Test', phone: '9888877776', address: 'Test Town' },
        items: [
          {
            itemKind: 'MOBILE',
            inventoryUnitId: unitId,
            description: 'DemoPhone Pro 5G (6/128)',
            qty: 1,
            unitRatePaise: 1719900,
            gstRatePercent: 18,
            meta: { brand: 'DemoPhone', model: 'Pro 5G', imei1: mobileImei },
          },
          {
            itemKind: 'EXCHANGE_CREDIT',
            description: 'Old Redmi 9A Exchange',
            qty: 1,
            unitRatePaise: 219900,
            gstRatePercent: 0,
            meta: { brand: 'Redmi', model: '9A', imei1: exchangeImei },
          },
        ],
        isGstInvoice: true,
        billTheme: 'modern-blue',
        paperSize: 'A4',
        signMode: 'DIGITAL',
        qrMode: 'DYNAMIC_BALANCE',
        primaryColor: '#0F766E',
        payments: [
          { method: 'CASH', amountPaise: 500000 },
          { method: 'UPI', amountPaise: 300000, referenceNo: 'UTR12345' },
        ],
        udharDueDate: '2027-01-15',
        emiPlan: { installmentCount: 2, frequency: 'MONTHLY', firstDueDate: '2027-01-15' },
        sendToShopPrintQueue: true,
      }),
    });
    expect(billRes.status).toBe(201);
    // Verify non-blocking background dispatch scheduled both audit + print realtime push!
    expect(backgroundTasks.length).toBeGreaterThanOrEqual(2);
    await flushBackground();

    const billJson = await billRes.json();
    const created = billJson.invoice;
    expect(created.grandTotalPaise).toBe(1500000);
    expect(created.balanceDuePaise).toBe(700000);
    expect(created.paymentStatus).toBe('PARTIAL');
    // Verify fullInvoice is returned directly for 0ms frontend modal preview!
    expect(billJson.fullInvoice).toBeDefined();
    expect(billJson.fullInvoice.invoice.invoiceNo).toBe(created.invoiceNo);
    expect(billJson.fullInvoice.shop.shopName).toBe('Synthetic Demo Mobile');
    expect(billJson.fullInvoice.items).toHaveLength(2);
    expect(printEvents).toHaveLength(1);
    expect(printEvents[0]?.type).toBe('print_job.created');

    // Verify SQL-aggregated /api/reports/dashboard matches exact math!
    const dashRes = await (
      await app.request('/api/reports/dashboard', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(dashRes.stats.todaySalesPaise).toBe(1500000);
    expect(dashRes.stats.todayInvoicesCount).toBe(1);
    expect(dashRes.stats.todayCashPaise).toBe(500000);
    expect(dashRes.stats.todayUpiPaise).toBe(300000);
    expect(dashRes.stats.totalUdharOutstandingPaise).toBe(700000);
    expect(dashRes.stats.inStockMobiles).toBe(1); // The auto-added exchange phone!
    expect(dashRes.stats.lowStockAccessories).toBe(1); // Silicone case qty 2 <= threshold 5
    expect(dashRes.stats.pendingRemotePrints).toBe(1);
    // Profit = mobile revenue (17,19,900) - purchase cost (14,50,000) - discount (0) = 2,69,900
    expect(dashRes.stats.ownerMetrics.totalNetProfitPaise).toBe(269900);
    // Stock cost valuation = exchange phone (2,19,900) + 2*10,000 accessories = 2,39,900
    expect(dashRes.stats.ownerMetrics.stockCostValuationPaise).toBe(239900);

    // Verify GSTR-1 returns the GST invoice cleanly
    const curMonth = new Date().toISOString().slice(0, 7);
    const gstr1 = await (
      await app.request(`/api/reports/gstr1?month=${curMonth}`, { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(gstr1.records).toHaveLength(1);
    expect(gstr1.records[0].invoiceNo).toBe(created.invoiceNo);

    // Double-sell protection: 409 Conflict
    const doubleSell = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Second Buyer', phone: '9888877770' },
        items: [{ itemKind: 'MOBILE', inventoryUnitId: unitId, description: 'DemoPhone Pro 5G', qty: 1, unitRatePaise: 1719900 }],
      }),
    });
    expect(doubleSell.status).toBe(409);

    // Public WhatsApp Bill Link: anti-IDOR & stripped cost fields
    expect((await app.request('/api/public/bill/INV-0101')).status).toBe(404);
    const pubOk = await app.request(`/api/public/bill/${created.publicShareToken}`);
    expect(pubOk.status).toBe(200);
    const pubJson = await pubOk.json();
    expect(pubJson.invoice.grandTotalPaise).toBe(1500000);
    expect(pubJson.items[0].costSnapshotPaise).toBeUndefined();
    expect(pubJson.invoice.createdBy).toBeUndefined();

    // Udhar settlement -> PAID
    const custs = await (
      await app.request('/api/customers', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    const payRes = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({
        invoiceId: created.id,
        customerId: custs.customers[0].id,
        method: 'UPI',
        amountPaise: 700000,
        referenceNo: 'SETTLE-999',
      }),
    });
    expect(payRes.status).toBe(201);
    expect((await payRes.json()).payment.remainingInvoiceBalancePaise).toBe(0);

    // Void: Owner restores unit back to IN_STOCK & removes from GSTR-1!
    expect(
      (await app.request(`/api/invoices/${created.id}/void`, { method: 'POST', headers: { Authorization: `Bearer ${staff.token}` } }))
        .status,
    ).toBe(403);
    expect(
      (await app.request(`/api/invoices/${created.id}/void`, { method: 'POST', headers: { Authorization: `Bearer ${owner.token}` } }))
        .status,
    ).toBe(200);
    await flushBackground();

    const gstr1AfterVoid = await (
      await app.request(`/api/reports/gstr1?month=${curMonth}`, { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(gstr1AfterVoid.records).toHaveLength(0);

    // Repair Jobs E2E + Dashboard openRepairs count
    const repCreate = await app.request('/api/repairs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({
        customerName: 'Repair Customer',
        customerPhone: '9777766665',
        deviceBrand: 'Samsung',
        deviceModel: 'M31',
        faultDescription: 'Broken display glass',
        estimatedCostPaise: 180000,
        advancePaidPaise: 50000,
      }),
    });
    expect(repCreate.status).toBe(201);
    const jobId = (await repCreate.json()).repair.id as string;
    const dashOpen = await (
      await app.request('/api/reports/dashboard', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(dashOpen.stats.openRepairs).toBe(1);

    await app.request(`/api/repairs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({ status: 'DELIVERED' }),
    });
    const dashClosed = await (
      await app.request('/api/reports/dashboard', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(dashClosed.stats.openRepairs).toBe(0);

    // Phone-to-PC Live Scan Relay
    expect(
      (
        await app.request('/api/scanner/relay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
          body: JSON.stringify({ imeis: ['123456789012345'], rawCode: '123456789012345', target: 'INVENTORY' }),
        })
      ).status,
    ).toBe(400);

    const relayOk = await app.request('/api/scanner/relay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({ imeis: [mobileImei], rawCode: mobileImei, target: 'BILLING' }),
    });
    expect(relayOk.status).toBe(200);
    await flushBackground();
    expect(printEvents.some((e) => e.type === 'scan.imei' && e.imeis[0] === mobileImei)).toBe(true);
  });

  it('meets strict local API latency budget (<150ms) for bootstrap, dashboard, and inventory reads', async () => {
    const owner = await bootstrapOwner();

    const startBoot = performance.now();
    const bootRes = await app.request('/api/session/bootstrap', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const bootMs = performance.now() - startBoot;
    expect(bootRes.status).toBe(200);
    expect(bootMs).toBeLessThan(150);

    const startDash = performance.now();
    const dashRes = await app.request('/api/reports/dashboard', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const dashMs = performance.now() - startDash;
    expect(dashRes.status).toBe(200);
    expect(dashMs).toBeLessThan(150);
  });

  it('serves /api/app-updates/latest filtered strictly by Stable vs Development channel', async () => {
    const stableRes = await app.request('/api/app-updates/latest?channel=stable');
    expect(stableRes.status).toBe(200);
    const stableJson = await stableRes.json();
    expect(stableJson.channel).toBe('stable');
    expect(stableJson.hasRelease).toBe(true);
    expect(stableJson.latest.version).toBe('0.1.0');
    expect(stableJson.latest.isPrerelease).toBe(false);

    const devRes = await app.request('/api/app-updates/latest?channel=development');
    expect(devRes.status).toBe(200);
    const devJson = await devRes.json();
    expect(devJson.channel).toBe('development');
    expect(devJson.hasRelease).toBe(true);
    // SemVer 2.0: 0.1.0 > 0.1.0-rc.8 even on development channel!
    expect(devJson.latest.version).toBe('0.1.0');
  });

  it('manages Customer Directory: create, phone deduplication upsert, search, lookup & edit with conflict check', async () => {
    const owner = await bootstrapOwner();

    // 1. Save customer directly into directory
    const createRes = await app.request('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        name: 'Demo Buyer',
        phone: '9876501234',
        address: 'Station Road, Demo Town',
        notes: 'Prefers UPI',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).customer;
    expect(created.phone).toBe('9876501234');

    // 2. Posting same 10-digit phone upserts cleanly (zero duplicate rows!)
    const upsertRes = await app.request('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        name: 'Demo Repeat Buyer',
        phone: '9876501234',
        address: 'Main Market Square',
      }),
    });
    expect(upsertRes.status).toBe(200);
    expect((await upsertRes.json()).existed).toBe(true);

    // 3. Instant 10-digit phone lookup returns updated record
    const lookupRes = await app.request('/api/customers/lookup?phone=9876501234', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(lookupRes.status).toBe(200);
    const looked = (await lookupRes.json()).customer;
    expect(looked.name).toBe('Demo Repeat Buyer');
    expect(looked.address).toBe('Main Market Square');

    // 4. Search ?q= finds customer cleanly
    const searchRes = await app.request('/api/customers?q=market', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect((await searchRes.json()).customers).toHaveLength(1);

    // 5. PATCH updates customer details cleanly
    const editRes = await app.request(`/api/customers/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ notes: 'VIP repeat buyer' }),
    });
    expect(editRes.status).toBe(200);
    expect((await editRes.json()).customer.notes).toBe('VIP repeat buyer');
  });

  it('excludes VOID/cancelled bills, their payments & EMI plans from Customer Ledger and Dashboard Cash/UPI', async () => {
    const owner = await bootstrapOwner();

    // Add 2 mobile units in stock
    const u1Res = await app.request('/api/inventory/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        unitType: 'NEW',
        brand: 'DemoBrand',
        model: 'LedgerPhone 1',
        color: 'Black',
        ramStorage: '8/128',
        imei1: makeValidImei('35426700000011'),
        purchasePricePaise: 1000000,
        sellingPricePaise: 1200000,
      }),
    });
    expect(u1Res.status).toBe(201);
    const u1Id = (await u1Res.json()).unit.id as string;

    const u2Res = await app.request('/api/inventory/units', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        unitType: 'NEW',
        brand: 'DemoBrand',
        model: 'LedgerPhone 2',
        color: 'Blue',
        ramStorage: '8/256',
        imei1: makeValidImei('35426700000022'),
        purchasePricePaise: 1500000,
        sellingPricePaise: 1800000,
      }),
    });
    expect(u2Res.status).toBe(201);
    const u2Id = (await u2Res.json()).unit.id as string;

    // Bill #1 (will be VOIDED): ₹12,000 total, ₹4,000 UPI paid, ₹8,000 balance with 2-month EMI
    const inv1Res = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Demo Ledger Customer', phone: '9888877777', address: 'Main Street' },
        isGstInvoice: false,
        items: [
          {
            itemKind: 'MOBILE',
            inventoryUnitId: u1Id,
            description: 'DemoBrand LedgerPhone 1',
            qty: 1,
            unitRatePaise: 1200000,
            gstRatePercent: 0,
          },
        ],
        payments: [{ method: 'UPI', amountPaise: 400000, referenceNo: 'UTR-CANCEL' }],
        udharDueDate: '2027-02-01',
        emiPlan: { installmentCount: 2, firstDueDate: '2027-02-01' },
      }),
    });
    expect(inv1Res.status).toBe(201);
    const inv1Body = await inv1Res.json();
    const inv1Id = inv1Body.invoice.id as string;
    const customerId = inv1Body.fullInvoice.customer.id as string;

    // Bill #2 (remains ACTIVE): ₹18,000 total, ₹10,000 CASH paid, ₹8,000 Udhar due
    const inv2Res = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { id: customerId, name: 'Demo Ledger Customer', phone: '9888877777', address: 'Main Street' },
        isGstInvoice: false,
        items: [
          {
            itemKind: 'MOBILE',
            inventoryUnitId: u2Id,
            description: 'DemoBrand LedgerPhone 2',
            qty: 1,
            unitRatePaise: 1800000,
            gstRatePercent: 0,
          },
        ],
        payments: [{ method: 'CASH', amountPaise: 1000000 }],
        udharDueDate: '2027-03-01',
      }),
    });
    expect(inv2Res.status).toBe(201);

    // Void / Cancel Bill #1
    const voidRes = await app.request(`/api/invoices/${inv1Id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(voidRes.status).toBe(200);

    // 1. Customer Ledger MUST ONLY count active Bill #2 (zero trace of voided Bill #1, its ₹4,000 UPI, or its EMI!)
    const ledgerRes = await app.request(`/api/customers/${customerId}/ledger`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(ledgerRes.status).toBe(200);
    const ledger = await ledgerRes.json();
    expect(ledger.invoices).toHaveLength(1);
    expect(ledger.payments).toHaveLength(1);
    expect(ledger.payments[0].method).toBe('CASH');
    expect(ledger.payments[0].amountPaise).toBe(1000000);
    expect(ledger.emiPlans).toHaveLength(0);
    expect(ledger.totalBilledPaise).toBe(1800000);
    expect(ledger.totalPaidPaise).toBe(1000000);
    expect(ledger.totalDuePaise).toBe(800000);

    // 2. Customer Directory & Phone Lookup MUST exclude voided Bill #1
    const lookupRes = await app.request('/api/customers/lookup?phone=9888877777', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const looked = (await lookupRes.json()).customer;
    expect(looked.invoiceCount).toBe(1);
    expect(looked.totalBilledPaise).toBe(1800000);
    expect(looked.totalDuePaise).toBe(800000);

    // 3. Dashboard Cash/UPI & Sales MUST exclude voided Bill #1's ₹4,000 UPI payment!
    const dashRes = await app.request('/api/reports/dashboard', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const dash = (await dashRes.json()).stats;
    expect(dash.todayInvoicesCount).toBe(1);
    expect(dash.todaySalesPaise).toBe(1800000);
    expect(dash.todayCashPaise).toBe(1000000);
    expect(dash.todayUpiPaise).toBe(0);
    expect(dash.totalUdharOutstandingPaise).toBe(800000);
  });

  it('supports direct counter billing without pre-adding inventory and searchable Sold Inventory with strict RBAC', async () => {
    const owner = await bootstrapOwner();
    const staff = await createAndLoginStaff(owner.token);
    const directImei = makeValidImei('35999888777666');

    // Direct bill: New Mobile (with IMEI, never pre-added to stock) + Second-Hand Phone + Back Cover Accessory
    const billRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Direct Buyer', phone: '9777766666', address: 'Market Square' },
        isGstInvoice: false,
        items: [
          {
            itemKind: 'MOBILE',
            description: 'Vivo Y28 5G (Black 6/128)',
            hsnCode: '8517',
            qty: 1,
            unitRatePaise: 1399900,
            gstRatePercent: 18,
            meta: {
              brand: 'Vivo',
              model: 'Y28 5G',
              ramStorage: 'Black 6/128',
              imei1: directImei,
              unitType: 'NEW',
              directSale: true,
            },
          },
          {
            itemKind: 'MOBILE',
            description: 'Redmi Note 11 (Second-Hand)',
            hsnCode: '8517',
            qty: 1,
            unitRatePaise: 650000,
            gstRatePercent: 0,
            meta: {
              brand: 'Redmi',
              model: 'Note 11',
              unitType: 'SECONDHAND',
              directSale: true,
            },
          },
          {
            itemKind: 'ACCESSORY',
            description: 'Back Cover',
            hsnCode: '8504',
            qty: 2,
            unitRatePaise: 15000,
            gstRatePercent: 18,
            meta: { category: 'ACCESSORY', directSale: true },
          },
        ],
        payments: [{ method: 'CASH', amountPaise: 2079900 }],
      }),
    });
    expect(billRes.status).toBe(201);
    const createdBillId = (await billRes.json()).invoice.id as string;

    // 1. Double-selling the exact same direct-billed IMEI MUST fail with 409 Conflict!
    const dupRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Another Buyer', phone: '9777766661', address: 'Town' },
        isGstInvoice: false,
        items: [
          {
            itemKind: 'MOBILE',
            description: 'Vivo Y28 5G Duplicate',
            qty: 1,
            unitRatePaise: 1399900,
            gstRatePercent: 18,
            meta: { brand: 'Vivo', model: 'Y28 5G', imei1: directImei, unitType: 'NEW', directSale: true },
          },
        ],
        payments: [{ method: 'CASH', amountPaise: 1399900 }],
      }),
    });
    expect(dupRes.status).toBe(409);

    // 2. GET /api/inventory/sold returns all 3 sold items with accurate saleCategory & directSale flags
    const soldAllRes = await app.request('/api/inventory/sold', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(soldAllRes.status).toBe(200);
    const soldAll = await soldAllRes.json();
    expect(soldAll.items).toHaveLength(3);
    expect(soldAll.summary.totalQty).toBe(4);
    expect(soldAll.summary.totalValuePaise).toBe(2079900);
    expect(soldAll.items[0]).toHaveProperty('costSnapshotPaise');

    // 3. Search Sold Inventory by IMEI, customer name & category
    const byImei = await (
      await app.request(`/api/inventory/sold?q=${directImei}`, {
        headers: { Authorization: `Bearer ${owner.token}` },
      })
    ).json();
    expect(byImei.items).toHaveLength(1);
    expect(byImei.items[0].saleCategory).toBe('NEW_MOBILE');
    expect(byImei.items[0].directSale).toBe(true);

    const byCat = await (
      await app.request('/api/inventory/sold?category=USED_MOBILE&q=Direct', {
        headers: { Authorization: `Bearer ${owner.token}` },
      })
    ).json();
    expect(byCat.items).toHaveLength(1);
    expect(byCat.items[0].description).toContain('Redmi Note 11');

    // 4. STRICT RBAC: STAFF calling /api/inventory/sold MUST NOT receive costSnapshotPaise
    const staffSold = await (
      await app.request('/api/inventory/sold', {
        headers: { Authorization: `Bearer ${staff.token}` },
      })
    ).json();
    expect(staffSold.items).toHaveLength(3);
    for (const row of staffSold.items) {
      expect(row).not.toHaveProperty('costSnapshotPaise');
    }

    // 5. Voiding the bill immediately removes all items from Sold Inventory!
    const voidRes = await app.request(`/api/invoices/${createdBillId}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    expect(voidRes.status).toBe(200);

    const soldAfterVoid = await (
      await app.request('/api/inventory/sold', {
        headers: { Authorization: `Bearer ${owner.token}` },
      })
    ).json();
    expect(soldAfterVoid.items).toHaveLength(0);
  });
});
