import { describe, it, expect } from 'vitest';
import {
  isValidImei,
  computeImeiCheckDigit,
  extractImeisFromOcrText,
  parseScannedBoxPayload,
  formatINR,
  amountInIndianWords,
  rupeesToPaise,
  calculateBill,
  encodeQrSvg,
  buildUpiUri,
  buildWhatsAppUrl,
  buildInvoiceWhatsAppMessage,
  compareSemver,
  isNewerVersion,
  parseReleasesAtomFeed,
  selectLatestReleaseForChannel,
  CreateMobileUnitSchema,
  ShopSettingsUpdateSchema,
} from '../index.js';

describe('@pos/shared — IMEI Luhn & OCR Extraction', () => {
  it('validates real Luhn-valid 15-digit IMEIs and rejects corrupted digits', () => {
    const valid1 = '35426792327076' + computeImeiCheckDigit('35426792327076');
    const valid2 = '86412305194211' + computeImeiCheckDigit('86412305194211');
    expect(isValidImei(valid1)).toBe(true);
    expect(isValidImei(valid2)).toBe(true);
    expect(isValidImei(`${valid1.slice(0, 14)}${(Number(valid1[14]) + 1) % 10}`)).toBe(false);
    expect(isValidImei('12345')).toBe(false);
    expect(isValidImei('12345678901234a')).toBe(false);
  });

  it('extracts valid IMEIs from noisy smartphone box OCR text', () => {
    const imeiA = '35693803564380' + computeImeiCheckDigit('35693803564380');
    const imeiB = '35693803564381' + computeImeiCheckDigit('35693803564381');
    const noisyText = `
      MODEL: DEMO PRO 5G
      IMEI1: ${imeiA.slice(0, 6)} ${imeiA.slice(6, 12)} ${imeiA.slice(12)}
      IMEI2: ${imeiB.replace(/0/g, 'O')}
      SERIAL: SN998811223344
      INVALID: 111111111111112
    `;
    const found = extractImeisFromOcrText(noisyText);
    expect(found).toEqual([imeiA, imeiB]);
  });

  it('deduplicates repeated IMEIs in OCR text and ignores non-IMEI numbers', () => {
    const imei1 = '35426792327076' + computeImeiCheckDigit('35426792327076');
    const text = `IMEI: ${imei1}\nBARCODE: ${imei1}\nPHONE: 9876543210`;
    expect(extractImeisFromOcrText(text)).toEqual([imei1]);
  });

  it('parses single barcode, dual-IMEI box QR codes with serial, and accessory SKUs cleanly', () => {
    const imei1 = '35426792327076' + computeImeiCheckDigit('35426792327076');
    const imei2 = '35426792327077' + computeImeiCheckDigit('35426792327077');

    expect(parseScannedBoxPayload(imei1)).toEqual({ imeis: [imei1], serialNo: null, rawCode: imei1 });

    const qrPayload = `BRAND:AIPLUS;IMEI1:${imei1};IMEI2:${imei2};S/N:R58N998877A`;
    expect(parseScannedBoxPayload(qrPayload)).toEqual({
      imeis: [imei1, imei2],
      serialNo: 'R58N998877A',
      rawCode: qrPayload,
    });

    expect(parseScannedBoxPayload('ACC-CHG-20W')).toEqual({
      imeis: [],
      serialNo: null,
      rawCode: 'ACC-CHG-20W',
    });
  });
});

describe('@pos/shared — Indian Currency & Words', () => {
  it('formats paise with Indian lakh/crore grouping and optional currency symbol', () => {
    expect(formatINR(1719900)).toBe('₹ 17,199.00');
    expect(formatINR(12500050)).toBe('₹ 1,25,000.50');
    expect(formatINR(1234567890)).toBe('₹ 1,23,45,678.90');
    expect(formatINR(-244900)).toBe('-₹ 2,449.00');
    expect(formatINR(0)).toBe('₹ 0.00');
    expect(formatINR(150000, false)).toBe('1,500.00');
  });

  it('converts amounts to accurate Indian English words including zero & crores', () => {
    expect(amountInIndianWords(0)).toBe('Rupees Zero Only');
    expect(amountInIndianWords(rupeesToPaise(15200))).toBe('Rupees Fifteen Thousand Two Hundred Only');
    expect(amountInIndianWords(rupeesToPaise(125000))).toBe('Rupees One Lakh Twenty Five Thousand Only');
    expect(amountInIndianWords(17550)).toBe('Rupees One Hundred Seventy Five and Fifty Paise Only');
    expect(amountInIndianWords(rupeesToPaise(10000000))).toBe('Rupees One Crore Only');
  });
});

describe('@pos/shared — Billing & GST Engine (Zero Rounding Drift)', () => {
  it('computes Simple Cash Memo with Exchange & Split Udhar accurately', () => {
    const result = calculateBill({
      items: [
        { itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 1719900, gstRatePercent: 18 },
        { itemKind: 'ACCESSORY', hsnCode: '8504', qty: 1, unitRatePaise: 45000, gstRatePercent: 18 },
        { itemKind: 'EXCHANGE_CREDIT', qty: 1, unitRatePaise: 244900, gstRatePercent: 0 },
      ],
      isGstInvoice: false,
      gstMode: 'INCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 0,
      paidTotalPaise: 800000,
    });

    expect(result.subtotalPaise).toBe(1764900);
    expect(result.exchangeCreditPaise).toBe(244900);
    expect(result.cgstTotalPaise).toBe(0);
    expect(result.sgstTotalPaise).toBe(0);
    expect(result.grandTotalPaise).toBe(1520000);
    expect(result.balanceDuePaise).toBe(720000);
    expect(result.paymentStatus).toBe('PARTIAL');
  });

  it('reverse-calculates GST Inclusive intra-state (CGST + SGST) with exact sum', () => {
    const result = calculateBill({
      items: [
        { itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 1719900, gstRatePercent: 18 },
        { itemKind: 'ACCESSORY', hsnCode: '8544', qty: 1, unitRatePaise: 30100, gstRatePercent: 18 },
      ],
      isGstInvoice: true,
      gstMode: 'INCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 0,
      paidTotalPaise: 1750000,
    });

    expect(result.grandTotalPaise).toBe(1750000);
    expect(result.taxableTotalPaise + result.cgstTotalPaise + result.sgstTotalPaise).toBe(1750000);
    expect(result.igstTotalPaise).toBe(0);
    expect(result.hsnSummary).toHaveLength(2);
    expect(result.paymentStatus).toBe('PAID');
  });

  it('applies IGST for inter-state GST Exclusive invoices', () => {
    const result = calculateBill({
      items: [{ itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 1000000, gstRatePercent: 18 }],
      isGstInvoice: true,
      gstMode: 'EXCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '07',
      discountPaise: 0,
      paidTotalPaise: 0,
    });

    expect(result.taxableTotalPaise).toBe(1000000);
    expect(result.igstTotalPaise).toBe(180000);
    expect(result.cgstTotalPaise).toBe(0);
    expect(result.sgstTotalPaise).toBe(0);
    expect(result.grandTotalPaise).toBe(1180000);
    expect(result.paymentStatus).toBe('UNPAID');
  });

  it('never drops grandTotal below zero when discount + exchange exceeds subtotal', () => {
    const result = calculateBill({
      items: [
        { itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 500000, gstRatePercent: 18 },
        { itemKind: 'EXCHANGE_CREDIT', qty: 1, unitRatePaise: 400000, gstRatePercent: 0 },
      ],
      isGstInvoice: false,
      gstMode: 'INCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 200000,
      paidTotalPaise: 0,
    });

    expect(result.grandTotalPaise).toBe(0);
    expect(result.balanceDuePaise).toBe(0);
    expect(result.paymentStatus).toBe('PAID');
  });
});

describe('@pos/shared — WhatsApp URL, Offline QR SVG & Strict Zod Validation', () => {
  it('normalizes 10-digit, 0-prefixed, and +91 Indian numbers into valid wa.me URLs', () => {
    expect(buildWhatsAppUrl('9876543210', 'Hello Shop')).toBe('https://wa.me/919876543210?text=Hello%20Shop');
    expect(buildWhatsAppUrl('+91 98765-43210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(buildWhatsAppUrl('09876543210', 'Test & 100%')).toBe('https://wa.me/919876543210?text=Test%20%26%20100%25');
    expect(buildWhatsAppUrl('', 'Broadcast')).toBe('https://wa.me/?text=Broadcast');
  });

  it('builds complete invoice WhatsApp messages with Udhar balance, public bill link & bilingual 30-day notice', () => {
    const msg = buildInvoiceWhatsAppMessage({
      shopName: 'Demo Mobile Shop',
      customerName: 'Karan',
      invoiceNo: 'INV-0101',
      grandTotalFormatted: '₹ 15,000.00',
      paidFormatted: '₹ 8,000.00',
      balanceFormatted: '₹ 7,000.00',
      balanceDuePaise: 700000,
      dueDate: '2027-01-15',
      publicBillUrl: 'https://example.workers.dev/bill/token.sig',
    });
    expect(msg).toContain('Demo Mobile Shop');
    expect(msg).toContain('INV-0101');
    expect(msg).toContain('₹ 7,000.00');
    expect(msg).toContain('2027-01-15');
    expect(msg).toContain('https://example.workers.dev/bill/token.sig');
    expect(msg).toContain('30 days');
    expect(msg).toContain('30 दिनों');
  });

  it('compares SemVer versions accurately across RC prereleases and Stable releases', () => {
    expect(compareSemver('v0.1.0-rc.7', 'v0.1.0-rc.6')).toBe(1);
    expect(compareSemver('0.1.0-rc.10', '0.1.0-rc.9')).toBe(1);
    expect(compareSemver('0.1.0', '0.1.0-rc.99')).toBe(1);
    expect(compareSemver('0.2.0-rc.1', '0.1.0')).toBe(1);
    expect(isNewerVersion('0.1.0-rc.8', '0.1.0-rc.7')).toBe(true);
    expect(isNewerVersion('0.1.0-rc.7', '0.1.0-rc.7')).toBe(false);
    expect(isNewerVersion('0.1.0-rc.6', '0.1.0-rc.7')).toBe(false);
  });

  it('selects latest release strictly per UpdateChannel (Stable vs Development)', () => {
    const releases = [
      {
        tag_name: 'v0.1.0-rc.9',
        draft: true,
        prerelease: true,
        assets: [{ name: 'app.apk', browser_download_url: 'https://example/draft.apk', size: 100 }],
      },
      {
        tag_name: 'v0.1.0-rc.8',
        draft: false,
        prerelease: true,
        assets: [
          { name: 'mobile-shop-pos-android-v0.1.0-rc.8.apk', browser_download_url: 'https://example/rc8.apk', size: 4500000 },
          { name: 'mobile-shop-pos-windows-v0.1.0-rc.8-setup.exe', browser_download_url: 'https://example/rc8.exe', size: 2200000 },
        ],
      },
      {
        tag_name: 'v0.1.0-rc.7',
        draft: false,
        prerelease: true,
        assets: [{ name: 'mobile-shop-pos-android-v0.1.0-rc.7.apk', browser_download_url: 'https://example/rc7.apk', size: 4400000 }],
      },
    ];

    expect(selectLatestReleaseForChannel(releases, 'stable')).toBeNull();
    const devLatest = selectLatestReleaseForChannel(releases, 'development');
    expect(devLatest?.version).toBe('0.1.0-rc.8');
    expect(devLatest?.android?.url).toBe('https://example/rc8.apk');
    expect(devLatest?.windows?.url).toBe('https://example/rc8.exe');

    const withStable = [
      ...releases,
      {
        tag_name: 'v0.1.0',
        draft: false,
        prerelease: false,
        assets: [{ name: 'mobile-shop-pos-windows-v0.1.0-setup.exe', browser_download_url: 'https://example/stable.exe', size: 2300000 }],
      },
    ];
    expect(selectLatestReleaseForChannel(withStable, 'stable')?.version).toBe('0.1.0');
    expect(selectLatestReleaseForChannel(withStable, 'development')?.version).toBe('0.1.0');
  });

  it('parses GitHub Releases Atom XML feed cleanly as rate-limit-free fallback', () => {
    const sampleAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <updated>2026-12-25T06:33:57Z</updated>
          <link rel="alternate" type="text/html" href="https://github.com/rahulhingve/A-1-mobile-shop/releases/tag/v0.1.0-rc.7"/>
        </entry>
      </feed>`;
    const parsed = parseReleasesAtomFeed(sampleAtom);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.tag_name).toBe('v0.1.0-rc.7');
    expect(parsed[0]?.prerelease).toBe(true);
    expect(parsed[0]?.assets?.[0]?.browser_download_url).toContain('mobile-shop-pos-android-v0.1.0-rc.7.apk');
  });

  it('generates valid SVG UPI QR code offline', () => {
    const uri = buildUpiUri({ upiId: 'demo@upi', shopName: 'Demo Mobile Shop', amountPaise: 500000, note: 'INV-101' });
    expect(uri).toContain('upi://pay?');
    expect(uri).toContain('am=5000.00');
    const svg = encodeQrSvg(uri);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('shape-rendering="crispEdges"');
  });

  it('rejects invalid IMEI and malicious primary color strings in Zod schemas', () => {
    const badMobile = CreateMobileUnitSchema.safeParse({
      brand: 'Demo',
      model: 'Phone X',
      imei1: '123456789012345',
      purchasePricePaise: 1000000,
      sellingPricePaise: 1200000,
    });
    expect(badMobile.success).toBe(false);

    const badColor = ShopSettingsUpdateSchema.safeParse({
      primaryColor: 'red; background:url(javascript:alert(1))',
    });
    expect(badColor.success).toBe(false);
  });
});
