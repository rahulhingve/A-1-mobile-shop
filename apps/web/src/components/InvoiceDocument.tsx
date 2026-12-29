import React, { useEffect, useMemo } from 'react';
import {
  amountInIndianWords,
  buildUpiUri,
  encodeQrSvg,
  formatINR,
  type BillTheme,
  type PaperSize,
  type QrMode,
  type SignMode,
} from '@pos/shared';
import { resolveMediaUrl, type InvoiceFullDTO } from '../lib/api';

interface InvoiceDocumentProps {
  data: InvoiceFullDTO;
  overrideTheme?: BillTheme;
  overridePaperSize?: PaperSize;
  overrideSignMode?: SignMode;
  overrideQrMode?: QrMode;
  overridePrimaryColor?: string;
}

/**
 * Dynamically synchronizes the browser's CSS @page rule with the selected A4 or A5 size
 * so "Print / Save as PDF" always opens at the exact paper dimensions with clean balanced margins.
 */
function useDynamicPrintPageRule(paperSize: PaperSize) {
  useEffect(() => {
    const styleId = 'pos-dynamic-page-size-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent =
      paperSize === 'A5'
        ? '@page { size: A5 portrait; margin: 5mm; }'
        : '@page { size: A4 portrait; margin: 6mm; }';

    return () => {
      // Keep last active page size until replaced
    };
  }, [paperSize]);
}

export const InvoiceDocument: React.FC<InvoiceDocumentProps> = ({
  data,
  overrideTheme,
  overridePaperSize,
  overrideSignMode,
  overrideQrMode,
  overridePrimaryColor,
}) => {
  const { invoice, customer, items, payments, shop, billedBy } = data;
  const theme = overrideTheme ?? invoice.billTheme;
  const paperSize: PaperSize = overridePaperSize ?? (theme === 'compact-a5' ? 'A5' : invoice.paperSize);
  const signMode = overrideSignMode ?? invoice.signMode;
  const qrMode = overrideQrMode ?? invoice.qrMode;
  const accent = overridePrimaryColor ?? invoice.primaryColor ?? '#1D4ED8';

  useDynamicPrintPageRule(paperSize);

  const isBW = theme === 'bw-inksaver';
  const isGold = theme === 'royal-gold';
  const isA5 = paperSize === 'A5' || theme === 'compact-a5';

  // Theme palette driven dynamically by shop primaryColor
  const headerBg = isBW ? '#FFFFFF' : isGold ? '#141311' : '#0B1220';
  const headerText = isBW ? '#111827' : '#FFFFFF';
  const accentTone = isBW ? '#111827' : isGold ? '#C9982C' : accent;
  const accentLight = isBW ? '#F3F4F6' : isGold ? '#FDF8E8' : `${accent}12`;
  const frameBorder = isBW ? '#111827' : isGold ? '#B58624' : '#94A3B8';
  const pageBg = isGold ? '#FFFDF7' : '#FFFFFF';

  const logoSrc = resolveMediaUrl(shop?.logoUrl);
  const signSrc = resolveMediaUrl(shop?.signatureUrl);

  const primaryMobile = useMemo(() => items.find((i) => i.itemKind === 'MOBILE'), [items]);

  const hsnRows = useMemo(() => {
    if (!invoice.isGstInvoice) return [];
    const map = new Map<
      string,
      { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; totalTax: number }
    >();
    for (const it of items) {
      if (it.itemKind === 'EXCHANGE_CREDIT') continue;
      const key = `${it.hsnCode || 'N/A'}-${it.gstRatePercent}`;
      const tax = it.cgstPaise + it.sgstPaise + it.igstPaise;
      const cur = map.get(key);
      if (cur) {
        cur.taxable += it.taxablePaise;
        cur.cgst += it.cgstPaise;
        cur.sgst += it.sgstPaise;
        cur.igst += it.igstPaise;
        cur.totalTax += tax;
      } else {
        map.set(key, {
          hsn: it.hsnCode || 'N/A',
          rate: it.gstRatePercent,
          taxable: it.taxablePaise,
          cgst: it.cgstPaise,
          sgst: it.sgstPaise,
          igst: it.igstPaise,
          totalTax: tax,
        });
      }
    }
    return Array.from(map.values());
  }, [invoice.isGstInvoice, items]);

  const qrSvgDataUrl = useMemo(() => {
    if (qrMode === 'HIDDEN' || !shop?.upiId) return null;
    const amount = qrMode === 'DYNAMIC_BALANCE' && invoice.balanceDuePaise > 0 ? invoice.balanceDuePaise : undefined;
    const uri = buildUpiUri({
      upiId: shop.upiId,
      shopName: shop.shopName,
      amountPaise: amount,
      note: invoice.invoiceNo,
    });
    const svg = encodeQrSvg(uri, isBW ? '#111827' : '#0F172A');
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }, [qrMode, shop, invoice.balanceDuePaise, invoice.invoiceNo, isBW]);

  const formattedDate = useMemo(() => {
    try {
      return new Date(invoice.billedAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return invoice.billedAt;
    }
  }, [invoice.billedAt]);

  return (
    <div
      data-paper-size={paperSize}
      className={`mx-auto flex flex-col text-slate-900 shadow-md ${isA5 ? 'invoice-sheet-a5' : 'invoice-sheet-a4'}`}
      style={{
        backgroundColor: pageBg,
        border: `1.5px solid ${frameBorder}`,
        borderRadius: isBW ? '2px' : isA5 ? '7px' : '9px',
        overflow: 'hidden',
        fontSize: isA5 ? '9.8px' : '12px',
        lineHeight: isA5 ? 1.35 : 1.45,
      }}
    >
      {/* Top GST strip for B&W Laser Ink-Saver */}
      {isBW && (
        <div
          className={`flex items-center justify-between border-b border-slate-900 bg-slate-100 font-bold uppercase tracking-wider text-slate-900 ${
            isA5 ? 'px-3 py-1 text-[8px]' : 'px-5 py-1.5 text-[9.5px]'
          }`}
        >
          <span>{invoice.isGstInvoice ? 'TAX INVOICE (GST)' : 'CASH MEMO / SALES BILL'}</span>
          <span>ORIGINAL FOR RECIPIENT</span>
        </div>
      )}

      {/* Brand Header */}
      <div
        className={`flex items-center justify-between gap-3 ${isA5 ? 'px-3.5 py-2.5' : 'px-6 py-4'}`}
        style={{
          backgroundColor: headerBg,
          color: headerText,
          borderBottom: `${isA5 ? '2.5px' : '3.5px'} solid ${accentTone}`,
        }}
      >
        <div className="flex min-w-0 items-center gap-3">
          {logoSrc ? (
            <img
              src={logoSrc}
              alt={shop?.shopName || 'Shop Logo'}
              className={`${isA5 ? 'h-12' : 'h-20'} w-auto shrink-0 rounded object-contain`}
            />
          ) : (
            <div
              className={`flex shrink-0 items-center justify-center rounded-lg font-black tracking-tight ${
                isA5 ? 'h-11 w-11 text-sm' : 'h-16 w-16 text-2xl'
              }`}
              style={{ backgroundColor: accentTone, color: '#FFFFFF' }}
            >
              {(shop?.shopName || 'MS').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h1 className={`${isA5 ? 'text-sm' : 'text-xl'} truncate font-extrabold tracking-tight`}>
              {shop?.shopName || 'Mobile Shop'}
            </h1>
            {shop?.tagline && (
              <div
                className={`${isA5 ? 'text-[8px]' : 'text-[10px]'} truncate font-semibold uppercase tracking-[0.14em]`}
                style={{ color: isBW ? '#4B5563' : isGold ? '#F3C962' : '#93C5FD' }}
              >
                {shop.tagline}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 text-right leading-snug">
          <div
            className={`${isA5 ? 'text-[11px]' : 'text-[15px]'} font-extrabold tracking-wide`}
            style={{ color: isBW ? '#111827' : isGold ? '#F3C962' : '#93C5FD' }}
          >
            {shop?.proprietorName}
          </div>
          <div
            className={`${isA5 ? 'max-w-[185px] text-[8.5px]' : 'max-w-[270px] text-[11px]'} ml-auto ${
              isBW ? 'text-slate-700' : 'text-slate-300'
            }`}
          >
            {shop?.address}
          </div>
          <div className={`mt-1 flex flex-wrap justify-end gap-1 font-semibold ${isA5 ? 'text-[8.2px]' : 'text-[10.5px]'}`}>
            <span
              className="rounded px-1.5 py-0.5 font-mono-num"
              style={{
                border: `1px solid ${isBW ? '#111827' : accentTone}`,
                backgroundColor: isBW ? '#FFFFFF' : 'rgba(255,255,255,0.08)',
              }}
            >
              Mob: +91 {shop?.phone}
            </span>
            {shop?.gstin && (
              <span
                className="rounded px-1.5 py-0.5 font-mono-num"
                style={{
                  border: `1px solid ${isBW ? '#111827' : accentTone}`,
                  backgroundColor: isBW ? '#FFFFFF' : 'rgba(255,255,255,0.08)',
                }}
              >
                GSTIN: {shop.gstin}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Document Meta Ribbon */}
      <div
        className={`flex items-center justify-between gap-2 border-b ${isA5 ? 'px-3.5 py-1.5' : 'px-6 py-2.5'}`}
        style={{ backgroundColor: accentLight, borderColor: isBW ? '#111827' : '#E2E8F0' }}
      >
        <div className="flex items-center gap-2">
          <span className={`${isA5 ? 'text-[10.5px]' : 'text-[13.5px]'} font-extrabold tracking-wide text-slate-950`}>
            {invoice.isGstInvoice ? 'TAX INVOICE' : 'SALES INVOICE / CASH MEMO'}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 font-bold uppercase tracking-wide ${isA5 ? 'text-[7.5px]' : 'text-[9.5px]'} ${
              invoice.paymentStatus === 'PAID'
                ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                : invoice.paymentStatus === 'VOID'
                  ? 'border border-rose-300 bg-rose-50 text-rose-800'
                  : 'border border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            {invoice.paymentStatus === 'PAID'
              ? 'Paid in Full'
              : invoice.paymentStatus === 'VOID'
                ? 'Voided'
                : 'Udhar Due'}
          </span>
        </div>
        <div className={`flex items-center gap-3 text-slate-700 ${isA5 ? 'text-[8.5px]' : 'text-[11px]'}`}>
          <span>
            No: <strong className="font-mono-num text-slate-950">{invoice.invoiceNo}</strong>
          </span>
          <span>
            Date: <strong className="text-slate-950">{formattedDate}</strong>
          </span>
        </div>
      </div>

      {/* Main Content Area (flex-1 grows smoothly; items never distort or stretch vertically!) */}
      <div className={`flex flex-1 flex-col ${isA5 ? 'gap-2.5 p-3' : 'gap-4 p-5'}`}>
        {/* Customer + Mobile Details — ALWAYS 2-column grid even on A5 (never collapses to mobile stack!) */}
        <div className={`grid ${primaryMobile ? 'grid-cols-2' : 'grid-cols-1'} ${isA5 ? 'gap-2' : 'gap-3.5'}`}>
          <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
            <div
              className={`font-bold uppercase tracking-wider ${isA5 ? 'px-2.5 py-1 text-[8px]' : 'px-3 py-1.5 text-[9.5px]'}`}
              style={{ backgroundColor: isBW ? '#F3F4F6' : '#0F172A', color: isBW ? '#111827' : '#FFFFFF' }}
            >
              Customer Details
            </div>
            <div className={`space-y-0.5 ${isA5 ? 'p-2 text-[9px]' : 'p-3 text-[11.5px]'}`}>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Name</span>
                <strong className="text-right text-slate-950">{customer?.name || 'Walk-in Customer'}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Mobile</span>
                <strong className="font-mono-num text-slate-950">+91 {customer?.phone}</strong>
              </div>
              {customer?.address && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Address</span>
                  <strong className="text-right text-slate-900">{customer.address}</strong>
                </div>
              )}
              {invoice.isGstInvoice && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">GSTIN</span>
                  <strong className="font-mono-num text-slate-900">{customer?.gstin || 'Unregistered (B2C)'}</strong>
                </div>
              )}
              {billedBy && !isA5 && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Billed By</span>
                  <span className="font-medium text-slate-700">{billedBy.name}</span>
                </div>
              )}
            </div>
          </div>

          {primaryMobile && (
            <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
              <div
                className={`flex items-center justify-between font-bold uppercase tracking-wider ${
                  isA5 ? 'px-2.5 py-1 text-[8px]' : 'px-3 py-1.5 text-[9.5px]'
                }`}
                style={{ backgroundColor: isBW ? '#F3F4F6' : accentTone, color: isBW ? '#111827' : '#FFFFFF' }}
              >
                <span>Mobile Handset Details</span>
                {primaryMobile.meta?.warrantyMonths ? (
                  <span className="opacity-90">{primaryMobile.meta.warrantyMonths}M Warranty</span>
                ) : null}
              </div>
              <div className={`space-y-1 ${isA5 ? 'p-2 text-[9px]' : 'p-3 text-[11.5px]'}`}>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                  <div className="truncate">
                    <span className="text-slate-500">Brand: </span>
                    <strong>{primaryMobile.meta?.brand || '-'}</strong>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-500">Model: </span>
                    <strong>{primaryMobile.meta?.model || '-'}</strong>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-500">Color: </span>
                    <strong>{primaryMobile.meta?.color || '-'}</strong>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-500">Spec: </span>
                    <strong>{primaryMobile.meta?.ramStorage || '-'}</strong>
                  </div>
                </div>
                {(primaryMobile.meta?.imei1 || primaryMobile.meta?.imei2) && (
                  <div className="grid grid-cols-2 gap-1.5 border-t border-dashed border-slate-300 pt-1">
                    <div className={`rounded ${isA5 ? 'px-1.5 py-0.5' : 'px-2 py-1'}`} style={{ backgroundColor: accentLight }}>
                      <div className={`${isA5 ? 'text-[7px]' : 'text-[8.5px]'} font-bold uppercase text-slate-500`}>IMEI 1</div>
                      <div className={`font-mono-num font-bold text-slate-950 ${isA5 ? 'text-[8.2px]' : 'text-[10.5px]'}`}>
                        {primaryMobile.meta?.imei1 || '-'}
                      </div>
                    </div>
                    <div className={`rounded ${isA5 ? 'px-1.5 py-0.5' : 'px-2 py-1'}`} style={{ backgroundColor: accentLight }}>
                      <div className={`${isA5 ? 'text-[7px]' : 'text-[8.5px]'} font-bold uppercase text-slate-500`}>IMEI 2</div>
                      <div className={`font-mono-num font-bold text-slate-950 ${isA5 ? 'text-[8.2px]' : 'text-[10.5px]'}`}>
                        {primaryMobile.meta?.imei2 || '-'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Line Items Table — crisp natural height (no forced stretching, clean professional proportion!) */}
        <div
          className="flex flex-col overflow-hidden rounded-md border border-slate-300 bg-white"
          style={{ minHeight: isA5 ? '28mm' : '42mm' }}
        >
          <table className="w-full border-collapse text-left">
            <thead>
              <tr
                style={{
                  backgroundColor: isBW ? '#F3F4F6' : headerBg,
                  color: isBW ? '#111827' : isGold ? '#F3C962' : '#FFFFFF',
                }}
              >
                <th className={`w-7 text-center font-bold uppercase ${isA5 ? 'px-1.5 py-1.5 text-[8px]' : 'px-2.5 py-2 text-[10px]'}`}>#</th>
                <th className={`font-bold uppercase ${isA5 ? 'px-1.5 py-1.5 text-[8px]' : 'px-2.5 py-2 text-[10px]'}`}>Item Description</th>
                {invoice.isGstInvoice && (
                  <th className={`text-center font-bold uppercase ${isA5 ? 'px-1 py-1.5 text-[8px]' : 'px-2 py-2 text-[10px]'}`}>HSN</th>
                )}
                <th className={`w-9 text-center font-bold uppercase ${isA5 ? 'px-1 py-1.5 text-[8px]' : 'px-2 py-2 text-[10px]'}`}>Qty</th>
                <th className={`text-right font-bold uppercase ${isA5 ? 'px-1.5 py-1.5 text-[8px]' : 'px-2.5 py-2 text-[10px]'}`}>
                  {invoice.isGstInvoice ? 'Taxable' : 'Rate (₹)'}
                </th>
                {invoice.isGstInvoice && (
                  <th className={`text-right font-bold uppercase ${isA5 ? 'px-1 py-1.5 text-[8px]' : 'px-2 py-2 text-[10px]'}`}>GST</th>
                )}
                <th className={`text-right font-bold uppercase ${isA5 ? 'px-1.5 py-1.5 text-[8px]' : 'px-2.5 py-2 text-[10px]'}`}>Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((it, idx) => {
                const isExchange = it.itemKind === 'EXCHANGE_CREDIT';
                const taxAmt = it.cgstPaise + it.sgstPaise + it.igstPaise;
                return (
                  <tr key={idx} className={isExchange ? 'bg-emerald-50/70' : idx % 2 === 1 ? 'bg-slate-50/60' : ''}>
                    <td className={`text-center font-mono-num text-slate-500 ${isA5 ? 'px-1.5 py-1.5' : 'px-2.5 py-2.5'}`}>{idx + 1}</td>
                    <td className={isA5 ? 'px-1.5 py-1.5' : 'px-2.5 py-2.5'}>
                      <div className={`font-semibold ${isExchange ? 'text-emerald-800' : 'text-slate-950'}`}>
                        {it.description}
                        {isExchange && (
                          <span className="ml-1 rounded bg-emerald-100 px-1 py-0.5 text-[7.5px] font-bold uppercase text-emerald-800">
                            Exchange
                          </span>
                        )}
                      </div>
                      {it.meta?.imei1 && (
                        <div className={`font-mono-num text-slate-500 ${isA5 ? 'text-[7.8px]' : 'text-[10px]'}`}>
                          IMEI 1: {it.meta.imei1}
                          {it.meta.imei2 ? ` | IMEI 2: ${it.meta.imei2}` : ''}
                        </div>
                      )}
                    </td>
                    {invoice.isGstInvoice && (
                      <td className={`text-center font-mono-num text-slate-600 ${isA5 ? 'px-1 py-1.5' : 'px-2 py-2.5'}`}>{it.hsnCode || '-'}</td>
                    )}
                    <td className={`text-center font-mono-num ${isA5 ? 'px-1 py-1.5' : 'px-2 py-2.5'}`}>{it.qty}</td>
                    <td className={`text-right font-mono-num ${isExchange ? 'text-emerald-700' : ''} ${isA5 ? 'px-1.5 py-1.5' : 'px-2.5 py-2.5'}`}>
                      {formatINR(invoice.isGstInvoice && !isExchange ? it.taxablePaise : it.unitRatePaise, false)}
                    </td>
                    {invoice.isGstInvoice && (
                      <td className={`text-right font-mono-num text-slate-600 ${isA5 ? 'px-1 py-1.5 text-[8.2px]' : 'px-2 py-2.5 text-[10.5px]'}`}>
                        {isExchange ? '—' : `${formatINR(taxAmt, false)} (${it.gstRatePercent}%)`}
                      </td>
                    )}
                    <td
                      className={`text-right font-mono-num font-bold ${isExchange ? 'text-emerald-700' : 'text-slate-950'} ${
                        isA5 ? 'px-1.5 py-1.5' : 'px-2.5 py-2.5'
                      }`}
                    >
                      {formatINR(it.lineTotalPaise, false)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* HSN Summary (only when GST Enabled) */}
        {invoice.isGstInvoice && hsnRows.length > 0 && (
          <div className={`overflow-hidden rounded border border-slate-300 bg-white ${isA5 ? 'text-[8.2px]' : 'text-[10px]'}`}>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-100 font-bold text-slate-700">
                  <th className="px-2 py-1 text-left">HSN/SAC</th>
                  <th className="px-2 py-1 text-right">Taxable</th>
                  <th className="px-2 py-1 text-right">CGST</th>
                  <th className="px-2 py-1 text-right">SGST</th>
                  <th className="px-2 py-1 text-right">IGST</th>
                  <th className="px-2 py-1 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono-num">
                {hsnRows.map((h) => (
                  <tr key={`${h.hsn}-${h.rate}`}>
                    <td className="px-2 py-1 font-semibold">
                      {h.hsn} ({h.rate}%)
                    </td>
                    <td className="px-2 py-1 text-right">{formatINR(h.taxable, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.cgst, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.sgst, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.igst, false)}</td>
                    <td className="px-2 py-1 text-right font-bold">{formatINR(h.totalTax, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Lower Split — ALWAYS 12-column (7 / 5) side-by-side on BOTH A4 & A5! */}
        <div className={`grid grid-cols-12 ${isA5 ? 'gap-2.5' : 'gap-4'}`}>
          <div className={`col-span-7 flex flex-col ${isA5 ? 'gap-2' : 'gap-3'}`}>
            <div
              className={`rounded border border-slate-200 bg-slate-50 ${isA5 ? 'px-2.5 py-1.5' : 'px-3 py-2'}`}
              style={{ borderLeft: `3.5px solid ${accentTone}` }}
            >
              <div className={`${isA5 ? 'text-[7.5px]' : 'text-[9px]'} font-bold uppercase tracking-wider text-slate-500`}>
                Amount in Words
              </div>
              <div className={`${isA5 ? 'text-[9px]' : 'text-[11.5px]'} font-bold text-slate-900`}>
                {amountInIndianWords(invoice.grandTotalPaise)}
              </div>
            </div>

            <div className={`rounded-md border border-slate-300 bg-white ${isA5 ? 'p-2' : 'p-3'}`}>
              <div
                className={`mb-1 flex items-center justify-between font-bold uppercase tracking-wider text-slate-700 ${
                  isA5 ? 'text-[8px]' : 'text-[9.5px]'
                }`}
              >
                <span>Payment &amp; Settlement</span>
                <span className="font-mono-num text-emerald-700">Paid: {formatINR(invoice.paidTotalPaise)}</span>
              </div>
              {payments.length > 0 ? (
                <div className={`mb-1.5 flex flex-wrap gap-1.5 ${isA5 ? 'text-[8.5px]' : 'text-[10.5px]'}`}>
                  {payments.map((p, idx) => (
                    <span
                      key={idx}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-800"
                    >
                      {p.method}: <strong className="font-mono-num">{formatINR(p.amountPaise)}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <div className={`mb-1.5 text-slate-500 ${isA5 ? 'text-[8.5px]' : 'text-[10.5px]'}`}>
                  Credit / Udhar Sale (No upfront payment).
                </div>
              )}

              {invoice.balanceDuePaise > 0 ? (
                <div
                  className={`flex items-center justify-between rounded border border-amber-400 bg-amber-50 text-amber-900 ${
                    isA5 ? 'px-2 py-1' : 'px-2.5 py-1.5'
                  }`}
                >
                  <div>
                    <div className={`${isA5 ? 'text-[8px]' : 'text-[9.5px]'} font-extrabold uppercase`}>
                      Pending Udhar Due
                    </div>
                    {invoice.udharDueDate && (
                      <div className={isA5 ? 'text-[7.5px]' : 'text-[9.5px]'}>Due: {invoice.udharDueDate}</div>
                    )}
                  </div>
                  <div className={`font-mono-num font-black ${isA5 ? 'text-xs' : 'text-sm'}`}>
                    {formatINR(invoice.balanceDuePaise)}
                  </div>
                </div>
              ) : (
                <div
                  className={`flex items-center justify-between rounded border border-emerald-300 bg-emerald-50 font-bold text-emerald-800 ${
                    isA5 ? 'px-2 py-1 text-[8.5px]' : 'px-2.5 py-1 text-[10.5px]'
                  }`}
                >
                  <span>Settled in Full</span>
                  <span className="font-mono-num">Balance: ₹ 0.00</span>
                </div>
              )}
            </div>

            {qrSvgDataUrl && shop?.upiId && (
              <div
                className={`flex items-center rounded-md border ${isA5 ? 'gap-2 p-2' : 'gap-3 p-2.5'}`}
                style={{ borderColor: isBW ? '#374151' : '#BFDBFE', backgroundColor: accentLight }}
              >
                <img
                  src={qrSvgDataUrl}
                  alt="Shop UPI QR Code"
                  className={`${isA5 ? 'h-12 w-12' : 'h-16 w-16'} shrink-0 rounded border border-slate-300 bg-white p-0.5`}
                />
                <div className={`min-w-0 leading-snug ${isA5 ? 'text-[8.5px]' : 'text-[10.5px]'}`}>
                  <div className="truncate font-extrabold text-slate-950">
                    {qrMode === 'DYNAMIC_BALANCE' && invoice.balanceDuePaise > 0
                      ? `Scan to Pay Balance (${formatINR(invoice.balanceDuePaise)})`
                      : `Scan & Pay via UPI`}
                  </div>
                  <div className={`text-slate-600 ${isA5 ? 'text-[7.5px]' : 'text-[9.5px]'}`}>
                    PhonePe • GPay • Paytm • BHIM
                  </div>
                  <div
                    className={`mt-0.5 inline-block rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono-num font-bold text-slate-800 ${
                      isA5 ? 'text-[7.8px]' : 'text-[9.5px]'
                    }`}
                  >
                    {shop.upiId}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className={`col-span-5 flex flex-col ${isA5 ? 'gap-2' : 'gap-3'}`}>
            <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
              <div className={`divide-y divide-slate-200 ${isA5 ? 'text-[9px]' : 'text-[11.5px]'}`}>
                <div className={`flex justify-between ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                  <span className="text-slate-600">{invoice.isGstInvoice ? 'Taxable Value' : 'Sub Total'}</span>
                  <strong className="font-mono-num">
                    {formatINR(invoice.isGstInvoice ? invoice.taxableTotalPaise : invoice.subtotalPaise)}
                  </strong>
                </div>
                {invoice.isGstInvoice && invoice.cgstPaise > 0 && (
                  <>
                    <div className={`flex justify-between ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                      <span className="text-slate-600">CGST</span>
                      <strong className="font-mono-num">{formatINR(invoice.cgstPaise)}</strong>
                    </div>
                    <div className={`flex justify-between ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                      <span className="text-slate-600">SGST</span>
                      <strong className="font-mono-num">{formatINR(invoice.sgstPaise)}</strong>
                    </div>
                  </>
                )}
                {invoice.isGstInvoice && invoice.igstPaise > 0 && (
                  <div className={`flex justify-between ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                    <span className="text-slate-600">IGST</span>
                    <strong className="font-mono-num">{formatINR(invoice.igstPaise)}</strong>
                  </div>
                )}
                {invoice.exchangeCreditPaise > 0 && (
                  <div className={`flex justify-between text-emerald-700 ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                    <span>Exchange</span>
                    <strong className="font-mono-num">- {formatINR(invoice.exchangeCreditPaise)}</strong>
                  </div>
                )}
                {invoice.discountPaise > 0 && (
                  <div className={`flex justify-between ${isA5 ? 'px-2.5 py-1' : 'px-3 py-1.5'}`}>
                    <span className="text-slate-600">Discount</span>
                    <strong className="font-mono-num">- {formatINR(invoice.discountPaise)}</strong>
                  </div>
                )}
              </div>
              <div
                className={`flex items-center justify-between ${isA5 ? 'px-2.5 py-2' : 'px-3 py-2.5'}`}
                style={{ backgroundColor: isBW ? '#111827' : headerBg, color: '#FFFFFF' }}
              >
                <span
                  className={`${isA5 ? 'text-[9px]' : 'text-xs'} font-extrabold uppercase tracking-wider`}
                  style={{ color: isGold ? '#F3C962' : '#93C5FD' }}
                >
                  Grand Total
                </span>
                <span className={`font-mono-num font-black ${isA5 ? 'text-xs' : 'text-base'}`}>
                  {formatINR(invoice.grandTotalPaise)}
                </span>
              </div>
            </div>

            {/* Authentic Rubber-Stamp Seal + Signature Block (Crisp dark seal, sign sits on horizontal line & lightly crosses stamp border — zero obscured text!) */}
            <div
              className={`flex flex-1 flex-col items-center justify-between rounded-md bg-white text-center ${
                isA5 ? 'p-2' : 'p-3'
              } ${signMode === 'MANUAL' ? 'border-2 border-dashed border-slate-400' : 'border border-slate-300'}`}
            >
              {signMode === 'DIGITAL' ? (
                <div className="my-auto flex w-full flex-col items-center justify-center py-0.5">
                  <div
                    className={`relative overflow-visible rounded-[4px] border-[1.5px] text-center ${
                      isA5 ? 'w-[138px] px-2 py-1' : 'w-[172px] px-2.5 py-1.5'
                    }`}
                    style={{
                      borderColor: isBW ? '#111827' : isGold ? '#85530E' : '#1E3A8A',
                      color: isBW ? '#111827' : isGold ? '#85530E' : '#1E3A8A',
                      boxShadow: `inset 0 0 0 1px ${isBW ? '#11182740' : isGold ? '#85530E45' : '#1E3A8A40'}`,
                      transform: 'rotate(-1.5deg)',
                    }}
                  >
                    {/* Crisp Top Seal Title (100% Unobstructed) */}
                    <div
                      className={`truncate font-black uppercase tracking-[0.06em] ${
                        isA5 ? 'text-[7px] leading-tight' : 'text-[9px] leading-tight'
                      }`}
                    >
                      For {shop?.shopName || 'Mobile Shop'}
                    </div>

                    {/* Open Center Signing Zone: Horizontal Signature Line + Signature Resting Directly Above & Lightly Crossing Right Seal Border (~5px) */}
                    <div
                      className={`relative flex w-full items-end justify-center ${
                        isA5 ? 'my-0.5 h-[28px]' : 'my-1 h-[40px]'
                      }`}
                    >
                      <div
                        className="w-[94%] border-b"
                        style={{ borderColor: isBW ? '#11182780' : isGold ? '#85530E70' : '#1E3A8A70' }}
                      />
                      {signSrc ? (
                        <img
                          src={signSrc}
                          alt="Authorized Signatory"
                          className={`pointer-events-none absolute bottom-[2px] w-auto max-w-none object-contain mix-blend-multiply ${
                            isA5 ? 'h-[28px]' : 'h-[38px]'
                          } ${isBW ? 'grayscale contrast-150' : ''}`}
                          style={{ transform: 'translateX(24px) rotate(-1.5deg)' }}
                        />
                      ) : (
                        <span
                          className={`absolute bottom-[4px] italic opacity-75 ${
                            isA5 ? 'text-[7px]' : 'text-[8.5px]'
                          }`}
                        >
                          Digitally Verified
                        </span>
                      )}
                    </div>

                    {/* Crisp Bottom Seal Role (100% Unobstructed) */}
                    <div
                      className={`font-black uppercase tracking-[0.18em] ${
                        isA5 ? 'text-[6.8px] leading-tight' : 'text-[8.5px] leading-tight'
                      }`}
                    >
                      PROPRIETOR
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className={`${isA5 ? 'text-[8.5px]' : 'text-[10.5px]'} font-extrabold uppercase tracking-wide text-slate-900`}>
                    For {shop?.shopName || 'Mobile Shop'}
                  </div>
                  <div
                    className={`my-1.5 flex w-4/5 items-end justify-center border-b border-slate-500 pb-1 italic text-slate-400 ${
                      isA5 ? 'min-h-[30px] text-[8px]' : 'min-h-[44px] text-[9.5px]'
                    }`}
                  >
                    [ Manual Sign &amp; Stamp ]
                  </div>
                </>
              )}

              <div className={`mt-1 w-full font-bold text-slate-700 ${isA5 ? 'text-[7.8px]' : 'text-[9.5px]'}`}>
                {shop?.proprietorName} — Authorized Signatory
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Terms & Footer — cleanly anchored to bottom of sheet */}
      <div
        className={`mt-auto flex items-end justify-between gap-3 border-t border-slate-200 bg-slate-50 text-slate-600 ${
          isA5 ? 'px-3.5 py-2 text-[7.8px]' : 'px-6 py-2.5 text-[9.5px]'
        }`}
      >
        <div className="max-w-[72%] leading-relaxed">
          <strong className="text-slate-900">Declaration &amp; Warranty: </strong>
          {shop?.declarationText}
        </div>
        <div className="shrink-0 text-right">
          <div className="border-t border-dashed border-slate-400 pt-1 font-bold text-slate-800">Customer Signature</div>
        </div>
      </div>

      <div
        className={`flex items-center justify-between font-semibold ${isA5 ? 'px-3.5 py-1.5 text-[8px]' : 'px-6 py-2 text-[10px]'}`}
        style={{ backgroundColor: isBW ? '#F3F4F6' : headerBg, color: isBW ? '#111827' : '#E2E8F0' }}
      >
        <span style={{ color: isBW ? '#111827' : isGold ? '#F3C962' : '#93C5FD' }}>
          Thank You! Visit Again — {shop?.shopName}
        </span>
        <span>{shop?.tagline || 'Verified Digital Invoice'}</span>
      </div>
    </div>
  );
};
