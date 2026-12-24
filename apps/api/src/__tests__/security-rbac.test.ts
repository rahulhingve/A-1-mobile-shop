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

describe('API Cyber-Security, RBAC Isolation & End-to-End Business Logic', () => {
  let app: ReturnType<typeof createApp>;
  let printEvents: ShopRealtimeEvent[];
  let tmpUploadDir: string;

  beforeEach(async () => {
    printEvents = [];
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
    });
  });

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
    return (await res.json()) as { token: string; user: { id: string; role: string } };
  }

  async function createAndLoginStaff(ownerToken: string) {
    const createRes = await app.request('/api/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        name: 'Counter Staff',
        phone: '9000000002',
        password: 'StaffPassword#2026',
        maxDiscountPaise: 25_000, // ₹250 cap
      }),
    });
    expect(createRes.status).toBe(201);

    const loginRes = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9000000002', password: 'StaffPassword#2026' }),
    });
    expect(loginRes.status).toBe(200);
    return (await loginRes.json()) as { token: string; user: { id: string; role: string } };
  }

  it('sets strict security headers and blocks unauthenticated access to every protected endpoint', async () => {
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');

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

  it('prevents duplicate shop bootstrap and enforces login brute-force rate limiting (429)', async () => {
    await bootstrapOwner();

    // Second bootstrap MUST fail with 409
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

    // 3 failed logins allowed, 4th blocked with 429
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
    // Owner adds mobile + accessory with purchase price & supplier info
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

    // Verify OWNER sees purchasePricePaise & ownerMetrics
    const ownerUnits = await (
      await app.request('/api/inventory/units', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(ownerUnits.units[0].purchasePricePaise).toBe(1400000);
    expect(ownerUnits.units[0].supplierName).toBe('Secret Wholesale Distributor');

    const ownerDash = await (
      await app.request('/api/reports/dashboard', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(ownerDash.stats.ownerMetrics).toBeDefined();

    // Verify STAFF sees ZERO cost/supplier/profit fields!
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

    const staffDash = await (
      await app.request('/api/reports/dashboard', { headers: { Authorization: `Bearer ${staff.token}` } })
    ).json();
    expect(staffDash.stats.ownerMetrics).toBeUndefined();

    // Verify STAFF gets 403 on Owner-only admin endpoints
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

    // Malicious SVG with script tag must be rejected by magic-byte check!
    const badUpload = await app.request('/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        scope: 'shop',
        dataBase64: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
      }),
    });
    expect(badUpload.status).toBe(400);

    // Valid PNG succeeds and returns HMAC-signed URL
    const okUpload = await app.request('/api/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ scope: 'owner', dataBase64: VALID_PNG_BASE64 }),
    });
    expect(okUpload.status).toBe(201);
    const { key, signedUrl } = await okUpload.json();

    // Accessing signed URL works
    const fetchOk = await app.request(signedUrl);
    expect(fetchOk.status).toBe(200);
    expect(fetchOk.headers.get('content-type')).toBe('image/png');

    // Tampering signature or attempting path traversal fails
    expect((await app.request(`/api/media/file/${key}?exp=9999999999&scope=owner&sig=forged`)).status).toBe(403);
    expect((await app.request(`/api/media/file/..%2F..%2Fetc%2Fpasswd?exp=9999999999&scope=shop&sig=abc`)).status).toBe(
      400,
    );
  });

  it('executes full POS flow: Billing + Exchange + Udhar + EMI + Double-Sell Guard + Public Link + Repayment + Void', async () => {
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

    // Staff attempting discount over their ₹250 cap MUST fail with 403!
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
        discountPaise: 50000, // ₹500 > ₹250 staff cap!
      }),
    });
    expect(overDiscountRes.status).toBe(403);

    // Owner creates bill remotely with Exchange + Split Cash/UPI + Udhar + 2-month EMI + Shop PC Print Queue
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
        isGstInvoice: false,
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
    const created = (await billRes.json()).invoice;
    expect(created.grandTotalPaise).toBe(1500000);
    expect(created.balanceDuePaise).toBe(700000);
    expect(created.paymentStatus).toBe('PARTIAL');
    expect(printEvents).toHaveLength(1);
    expect(printEvents[0]?.type).toBe('print_job.created');

    // Double-sell protection: Selling exact same IMEI again MUST fail with 409 Conflict!
    const doubleSell = await app.request('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        customer: { name: 'Second Buyer', phone: '9888877770' },
        items: [
          {
            itemKind: 'MOBILE',
            inventoryUnitId: unitId,
            description: 'DemoPhone Pro 5G',
            qty: 1,
            unitRatePaise: 1719900,
          },
        ],
      }),
    });
    expect(doubleSell.status).toBe(409);

    // Exchanged phone should automatically exist in inventory as EXCHANGE / IN_STOCK!
    const invUnits = await (
      await app.request(`/api/inventory/units?q=${exchangeImei}`, {
        headers: { Authorization: `Bearer ${owner.token}` },
      })
    ).json();
    expect(invUnits.units).toHaveLength(1);
    expect(invUnits.units[0].unitType).toBe('EXCHANGE');
    expect(invUnits.units[0].status).toBe('IN_STOCK');

    // Public WhatsApp Bill Link: works unauthenticated, strips internal/cost data, blocks invalid token!
    const pubBad = await app.request('/api/public/bill/INV-0101');
    expect(pubBad.status).toBe(404);

    const pubOk = await app.request(`/api/public/bill/${created.publicShareToken}`);
    expect(pubOk.status).toBe(200);
    const pubJson = await pubOk.json();
    expect(pubJson.invoice.grandTotalPaise).toBe(1500000);
    expect(pubJson.items[0].costSnapshotPaise).toBeUndefined();
    expect(pubJson.invoice.createdBy).toBeUndefined();

    // Record remaining ₹7,000 Udhar repayment -> settles invoice to PAID!
    const custs = await (
      await app.request('/api/customers', { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    const customerId = custs.customers[0].id as string;
    const payRes = await app.request('/api/payments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({
        invoiceId: created.id,
        customerId,
        method: 'UPI',
        amountPaise: 700000,
        referenceNo: 'SETTLE-999',
      }),
    });
    expect(payRes.status).toBe(201);
    expect((await payRes.json()).payment.remainingInvoiceBalancePaise).toBe(0);

    // Staff cannot void invoice (403); Owner CAN void and restores unit back to IN_STOCK!
    expect(
      (await app.request(`/api/invoices/${created.id}/void`, { method: 'POST', headers: { Authorization: `Bearer ${staff.token}` } }))
        .status,
    ).toBe(403);
    expect(
      (await app.request(`/api/invoices/${created.id}/void`, { method: 'POST', headers: { Authorization: `Bearer ${owner.token}` } }))
        .status,
    ).toBe(200);

    const restored = await (
      await app.request(`/api/inventory/units?q=${mobileImei}`, { headers: { Authorization: `Bearer ${owner.token}` } })
    ).json();
    expect(restored.units[0].status).toBe('IN_STOCK');

    // Phone-to-PC Live Scan Relay: rejects unauthenticated (401), rejects invalid IMEI (400), relays valid scan!
    const relayUnauth = await app.request('/api/scanner/relay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imeis: [mobileImei], rawCode: mobileImei, target: 'BILLING' }),
    });
    expect(relayUnauth.status).toBe(401);

    const relayBad = await app.request('/api/scanner/relay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({ imeis: ['123456789012345'], rawCode: '123456789012345', target: 'INVENTORY' }),
    });
    expect(relayBad.status).toBe(400);

    const relayOk = await app.request('/api/scanner/relay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${staff.token}` },
      body: JSON.stringify({ imeis: [mobileImei], rawCode: mobileImei, target: 'BILLING' }),
    });
    expect(relayOk.status).toBe(200);
    expect(printEvents.some((e) => e.type === 'scan.imei' && e.imeis[0] === mobileImei)).toBe(true);
  });
});
