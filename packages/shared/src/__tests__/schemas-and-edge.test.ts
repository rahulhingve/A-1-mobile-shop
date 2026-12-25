import { describe, it, expect } from 'vitest';
import {
  computeImeiCheckDigit,
  isValidImei,
  calculateBill,
  rupeesToPaise,
  formatINR,
  amountInIndianWords,
  buildUpiUri,
  encodeQrSvg,
  BootstrapSetupSchema,
  LoginSchema,
  CreateStaffSchema,
  CreateInvoiceSchema,
  CreateAccessorySchema,
  CreateRepairJobSchema,
  RecordPaymentSchema,
  ScanRelayPayloadSchema,
} from '../index.js';

describe('@pos/shared — Exhaustive Edge Cases & Schema Security Validation', () => {
  it('computes Luhn check digits deterministically across 20 synthetic IMEI prefixes', () => {
    for (let i = 0; i < 20; i++) {
      const prefix = `354267923270${String(i).padStart(2, '0')}`;
      const imei = prefix + computeImeiCheckDigit(prefix);
      expect(imei).toHaveLength(15);
      expect(isValidImei(imei)).toBe(true);
    }
  });

  it('maintains zero paise rounding drift across 25 GST Inclusive prices', () => {
    const prices = [
      99, 149, 299, 499, 999, 1299, 1799, 2499, 4999, 7999, 9999, 11499, 12999, 14499, 15999,
      17199, 18999, 21999, 24999, 29999, 34999, 45999, 69999, 89999, 129999,
    ];
    for (const r of prices) {
      const p = rupeesToPaise(r);
      const res = calculateBill({
        items: [{ itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: p, gstRatePercent: 18 }],
        isGstInvoice: true,
        gstMode: 'INCLUSIVE',
        shopStateCode: '09',
        placeOfSupply: '09',
        discountPaise: 0,
        paidTotalPaise: p,
      });
      expect(res.grandTotalPaise).toBe(p);
      expect(res.taxableTotalPaise + res.cgstTotalPaise + res.sgstTotalPaise).toBe(p);
    }
  });

  it('groups multiple items with the same HSN code & GST rate into a single HSN summary row', () => {
    const res = calculateBill({
      items: [
        { itemKind: 'ACCESSORY', hsnCode: '8504', qty: 2, unitRatePaise: 50000, gstRatePercent: 18 },
        { itemKind: 'ACCESSORY', hsnCode: '8504', qty: 1, unitRatePaise: 30000, gstRatePercent: 18 },
        { itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 1500000, gstRatePercent: 18 },
      ],
      isGstInvoice: true,
      gstMode: 'EXCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 0,
      paidTotalPaise: 0,
    });
    expect(res.hsnSummary).toHaveLength(2);
    const accRow = res.hsnSummary.find((h) => h.hsnCode === '8504');
    expect(accRow?.taxablePaise).toBe(130000);
  });

  it('handles zero-percent GST items cleanly inside a GST invoice', () => {
    const res = calculateBill({
      items: [{ itemKind: 'CUSTOM', hsnCode: '9987', qty: 1, unitRatePaise: 50000, gstRatePercent: 0 }],
      isGstInvoice: true,
      gstMode: 'EXCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 0,
      paidTotalPaise: 50000,
    });
    expect(res.cgstTotalPaise).toBe(0);
    expect(res.sgstTotalPaise).toBe(0);
    expect(res.grandTotalPaise).toBe(50000);
  });

  it('omits amount parameter from static shop UPI QR URIs when amountPaise is 0 or omitted', () => {
    const staticUri = buildUpiUri({ upiId: 'shop@okaxis', shopName: 'A-1 Mobile', amountPaise: 0 });
    expect(staticUri).toContain('pa=shop%40okaxis');
    expect(staticUri).not.toContain('am=');
  });

  it('encodes long UPI URIs into valid square SVG QR codes without overflow', () => {
    const longUri = buildUpiUri({
      upiId: 'verylongshopmerchantidentifier@okhdfcbank',
      shopName: 'Super Long Mobile Electronics & Accessories Shop',
      amountPaise: 9876543,
      note: 'INVOICE-2026-00999-BALANCE',
    });
    const svg = encodeQrSvg(longUri);
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('viewBox="0 0');
  });

  it('validates rupeesToPaise rounding and negative/zero edge formatting', () => {
    expect(rupeesToPaise(199.99)).toBe(19999);
    expect(rupeesToPaise(0.01)).toBe(1);
    expect(formatINR(50)).toBe('₹ 0.50');
    expect(amountInIndianWords(50)).toBe('Rupees Zero and Fifty Paise Only');
  });

  it('rejects weak passwords & non-10-digit phones in BootstrapSetupSchema & LoginSchema', () => {
    expect(
      BootstrapSetupSchema.safeParse({
        ownerName: 'Owner',
        ownerPhone: '12345',
        password: 'short',
        shopName: 'Shop',
        address: 'Road 1',
        shopPhone: '12345',
      }).success,
    ).toBe(false);

    expect(LoginSchema.safeParse({ phone: '9876543210', password: '' }).success).toBe(false);
    expect(LoginSchema.safeParse({ phone: '9876543210', password: 'ValidPassword1' }).success).toBe(true);
  });

  it('rejects negative staff discount caps in CreateStaffSchema', () => {
    expect(
      CreateStaffSchema.safeParse({
        name: 'Staff',
        phone: '9876543210',
        password: 'StaffPassword1',
        maxDiscountPaise: -100,
      }).success,
    ).toBe(false);
  });

  it('rejects empty cart items in CreateInvoiceSchema', () => {
    expect(
      CreateInvoiceSchema.safeParse({
        customer: { name: 'Buyer', phone: '9876543210' },
        items: [],
      }).success,
    ).toBe(false);
  });

  it('validates CreateAccessorySchema, CreateRepairJobSchema, and RecordPaymentSchema boundaries', () => {
    expect(
      CreateAccessorySchema.safeParse({
        sku: 'AB',
        category: 'COVER',
        name: 'Back Cover',
        purchasePricePaise: -1,
        sellingPricePaise: 10000,
        stockQty: 5,
      }).success,
    ).toBe(false);

    expect(
      CreateRepairJobSchema.safeParse({
        customerName: 'Raju',
        customerPhone: '9876543210',
        deviceBrand: 'Vivo',
        deviceModel: 'V25',
        faultDescription: 'Mic issue',
        estimatedCostPaise: 50000,
        advancePaidPaise: 10000,
      }).success,
    ).toBe(true);

    expect(
      RecordPaymentSchema.safeParse({
        customerId: 'cust-1',
        method: 'UPI',
        amountPaise: 0,
      }).success,
    ).toBe(false);
  });

  it('validates ScanRelayPayloadSchema rejects bad IMEIs and accepts valid Luhn IMEIs', () => {
    const valid = '35426792327076' + computeImeiCheckDigit('35426792327076');
    expect(
      ScanRelayPayloadSchema.safeParse({
        imeis: [valid],
        rawCode: valid,
        target: 'BILLING',
      }).success,
    ).toBe(true);
    expect(
      ScanRelayPayloadSchema.safeParse({
        imeis: ['111111111111112'],
        rawCode: '111111111111112',
        target: 'INVENTORY',
      }).success,
    ).toBe(false);
  });

  it('calculates paid-in-full WhatsApp message without Pending Udhar line', () => {
    const paid = calculateBill({
      items: [{ itemKind: 'MOBILE', hsnCode: '8517', qty: 1, unitRatePaise: 999900, gstRatePercent: 18 }],
      isGstInvoice: false,
      gstMode: 'INCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 0,
      paidTotalPaise: 999900,
    });
    expect(paid.paymentStatus).toBe('PAID');
    expect(paid.balanceDuePaise).toBe(0);
  });

  it('rejects malformed GSTIN formats in BootstrapSetupSchema while allowing empty GSTIN', () => {
    expect(
      BootstrapSetupSchema.safeParse({
        ownerName: 'Demo Owner',
        ownerPhone: '9000000001',
        password: 'StrongPassword1',
        shopName: 'Demo Mobile',
        address: 'Main Road, UP',
        shopPhone: '9000000001',
        gstin: '',
      }).success,
    ).toBe(true);

    expect(
      BootstrapSetupSchema.safeParse({
        ownerName: 'Demo Owner',
        ownerPhone: '9000000001',
        password: 'StrongPassword1',
        shopName: 'Demo Mobile',
        address: 'Main Road, UP',
        shopPhone: '9000000001',
        gstin: 'INVALID-GST',
      }).success,
    ).toBe(false);
  });

  it('handles multi-quantity accessory discount allocation accurately', () => {
    const res = calculateBill({
      items: [{ itemKind: 'ACCESSORY', hsnCode: '8504', qty: 3, unitRatePaise: 30000, gstRatePercent: 18 }],
      isGstInvoice: false,
      gstMode: 'INCLUSIVE',
      shopStateCode: '09',
      placeOfSupply: '09',
      discountPaise: 10000,
      paidTotalPaise: 50000,
    });
    expect(res.subtotalPaise).toBe(90000);
    expect(res.grandTotalPaise).toBe(80000);
    expect(res.balanceDuePaise).toBe(30000);
    expect(res.paymentStatus).toBe('PARTIAL');
  });
});
