/**
 * Paise-accurate Indian Retail Billing & Optional GST Calculator.
 * Supports:
 *  - Simple Cash Memo (isGstInvoice = false)
 *  - GST-Inclusive reverse calculation (zero 1-paisa rounding drift!)
 *  - GST-Exclusive forward calculation
 *  - Intra-state (CGST + SGST) vs Inter-state (IGST)
 *  - Old Phone Exchange Credits (deducted cleanly from net payable)
 *  - HSN/SAC Summary breakdown
 */

export type ItemKind = 'MOBILE' | 'ACCESSORY' | 'EXCHANGE_CREDIT' | 'REPAIR_LABOR' | 'CUSTOM';
export type GstMode = 'INCLUSIVE' | 'EXCLUSIVE';

export interface BillLineInput {
  itemKind: ItemKind;
  hsnCode?: string;
  qty: number;
  unitRatePaise: number; // Positive for normal goods, positive or negative for EXCHANGE_CREDIT (normalized below)
  gstRatePercent: number; // e.g., 0, 5, 12, 18, 28
}

export interface ComputedBillLine {
  itemKind: ItemKind;
  hsnCode: string;
  qty: number;
  unitRatePaise: number;
  gstRatePercent: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  lineTotalPaise: number;
}

export interface HsnSummaryRow {
  hsnCode: string;
  gstRatePercent: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
}

export interface BillCalculationInput {
  items: BillLineInput[];
  isGstInvoice: boolean;
  gstMode: GstMode;
  shopStateCode: string; // e.g., "09" for Uttar Pradesh
  placeOfSupply: string; // e.g., "09"
  discountPaise: number;
  paidTotalPaise: number;
}

export interface BillCalculationResult {
  lines: ComputedBillLine[];
  hsnSummary: HsnSummaryRow[];
  subtotalPaise: number;
  exchangeCreditPaise: number;
  discountPaise: number;
  taxableTotalPaise: number;
  cgstTotalPaise: number;
  sgstTotalPaise: number;
  igstTotalPaise: number;
  grandTotalPaise: number;
  paidTotalPaise: number;
  balanceDuePaise: number;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID';
}

export function calculateBill(input: BillCalculationInput): BillCalculationResult {
  const isInterState =
    input.isGstInvoice &&
    input.placeOfSupply.trim() !== '' &&
    input.placeOfSupply.trim() !== input.shopStateCode.trim();

  const lines: ComputedBillLine[] = [];
  let subtotalPaise = 0;
  let exchangeCreditPaise = 0;
  let taxableTotalPaise = 0;
  let cgstTotalPaise = 0;
  let sgstTotalPaise = 0;
  let igstTotalPaise = 0;
  let grossGoodsTotalPaise = 0;

  const hsnMap = new Map<string, HsnSummaryRow>();

  for (const item of input.items) {
    const qty = Math.max(1, Math.round(item.qty));
    const hsnCode = (item.hsnCode || '').trim() || (item.itemKind === 'MOBILE' ? '8517' : '');

    // Old phone exchange is treated as a negative credit against net payable (not taxed as positive sale)
    if (item.itemKind === 'EXCHANGE_CREDIT') {
      const creditUnit = Math.abs(Math.round(item.unitRatePaise));
      const creditTotal = creditUnit * qty;
      exchangeCreditPaise += creditTotal;
      lines.push({
        itemKind: 'EXCHANGE_CREDIT',
        hsnCode,
        qty,
        unitRatePaise: -creditUnit,
        gstRatePercent: 0,
        taxablePaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        lineTotalPaise: -creditTotal,
      });
      continue;
    }

    const ratePaise = Math.max(0, Math.round(item.unitRatePaise));
    const rawLineAmount = ratePaise * qty;
    subtotalPaise += rawLineAmount;

    if (!input.isGstInvoice || item.gstRatePercent <= 0) {
      grossGoodsTotalPaise += rawLineAmount;
      taxableTotalPaise += rawLineAmount;
      lines.push({
        itemKind: item.itemKind,
        hsnCode,
        qty,
        unitRatePaise: ratePaise,
        gstRatePercent: input.isGstInvoice ? item.gstRatePercent : 0,
        taxablePaise: rawLineAmount,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        lineTotalPaise: rawLineAmount,
      });
      continue;
    }

    const gstRate = item.gstRatePercent;
    let taxablePaise: number;
    let totalTaxPaise: number;
    let lineTotalPaise: number;

    if (input.gstMode === 'INCLUSIVE') {
      // Exact reverse calc: lineTotal is fixed to rawLineAmount; split without 1-paisa drift!
      lineTotalPaise = rawLineAmount;
      taxablePaise = Math.round((rawLineAmount * 100) / (100 + gstRate));
      totalTaxPaise = lineTotalPaise - taxablePaise;
    } else {
      taxablePaise = rawLineAmount;
      totalTaxPaise = Math.round((taxablePaise * gstRate) / 100);
      lineTotalPaise = taxablePaise + totalTaxPaise;
    }

    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;

    if (isInterState) {
      igstPaise = totalTaxPaise;
    } else {
      // Split evenly; if odd paisa, keep exact sum (cgst + sgst == totalTaxPaise)
      cgstPaise = Math.floor(totalTaxPaise / 2);
      sgstPaise = totalTaxPaise - cgstPaise;
    }

    grossGoodsTotalPaise += lineTotalPaise;
    taxableTotalPaise += taxablePaise;
    cgstTotalPaise += cgstPaise;
    sgstTotalPaise += sgstPaise;
    igstTotalPaise += igstPaise;

    lines.push({
      itemKind: item.itemKind,
      hsnCode,
      qty,
      unitRatePaise: ratePaise,
      gstRatePercent: gstRate,
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      lineTotalPaise,
    });

    const key = `${hsnCode || 'NA'}__${gstRate}`;
    const existing = hsnMap.get(key);
    if (existing) {
      existing.taxablePaise += taxablePaise;
      existing.cgstPaise += cgstPaise;
      existing.sgstPaise += sgstPaise;
      existing.igstPaise += igstPaise;
      existing.totalTaxPaise += totalTaxPaise;
    } else {
      hsnMap.set(key, {
        hsnCode: hsnCode || 'N/A',
        gstRatePercent: gstRate,
        taxablePaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        totalTaxPaise,
      });
    }
  }

  const discountPaise = Math.max(0, Math.round(input.discountPaise));
  const grandTotalPaise = Math.max(0, grossGoodsTotalPaise - exchangeCreditPaise - discountPaise);
  const paidTotalPaise = Math.max(0, Math.round(input.paidTotalPaise));
  const balanceDuePaise = Math.max(0, grandTotalPaise - paidTotalPaise);

  let paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID';
  if (balanceDuePaise === 0) {
    paymentStatus = 'PAID';
  } else if (paidTotalPaise > 0) {
    paymentStatus = 'PARTIAL';
  } else {
    paymentStatus = 'UNPAID';
  }

  return {
    lines,
    hsnSummary: Array.from(hsnMap.values()),
    subtotalPaise,
    exchangeCreditPaise,
    discountPaise,
    taxableTotalPaise,
    cgstTotalPaise,
    sgstTotalPaise,
    igstTotalPaise,
    grandTotalPaise,
    paidTotalPaise,
    balanceDuePaise,
    paymentStatus,
  };
}
