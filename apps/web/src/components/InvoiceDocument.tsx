import React, { useMemo } from 'react';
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
  const paperSize = overridePaperSize ?? (theme === 'compact-a5' ? 'A5' : invoice.paperSize);
  const signMode = overrideSignMode ?? invoice.signMode;
  const qrMode = overrideQrMode ?? invoice.qrMode;
  const accent = overridePrimaryColor ?? invoice.primaryColor ?? '#1D4ED8';

  const isBW = theme === 'bw-inksaver';
  const isGold = theme === 'royal-gold';
  const isCompact = paperSize === 'A5' || theme === 'compact-a5';

  // Theme palette driven dynamically by shop primaryColor!
  const headerBg = isBW ? '#FFFFFF' : isGold ? '#141311' : '#0B1220';
  const headerText = isBW ? '#111827' : '#FFFFFF';
  const accentTone = isBW ? '#111827' : isGold ? '#C9982C' : accent;
  const accentLight = isBW ? '#F3F4F6' : isGold ? '#FDF8E8' : `${accent}14`;
  const frameBorder = isBW ? '#111827' : isGold ? '#B58624' : '#CBD5E1';

  const logoSrc = resolveMediaUrl(shop?.logoUrl);
  const signSrc = resolveMediaUrl(shop?.signatureUrl);

  // Extract first mobile item for dedicated Mobile Device Details box
  const primaryMobile = useMemo(() => items.find((i) => i.itemKind === 'MOBILE'), [items]);

  // Compute HSN summary when GST is enabled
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
      className={`mx-auto bg-white text-slate-900 shadow-sm print:shadow-none ${isCompact ? 'max-w-[148mm]' : 'max-w-[210mm]'}`}
      style={{
        border: `1.5px solid ${frameBorder}`,
        borderRadius: isBW ? '2px' : '10px',
        overflow: 'hidden',
        fontSize: isCompact ? '11px' : '12.5px',
      }}
    >
      {/* Top GST strip for B&W Laser Ink-Saver */}
      {isBW && (
        <div className="flex items-center justify-between border-b border-slate-900 bg-slate-100 px-4 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-900">
          <span>{invoice.isGstInvoice ? 'TAX INVOICE (GST)' : 'CASH MEMO / SALES BILL'}</span>
          <span>ORIGINAL FOR RECIPIENT</span>
        </div>
      )}

      {/* Brand Header */}
      <div
        className={`flex items-center justify-between gap-4 ${isCompact ? 'px-4 py-3' : 'px-6 py-4'}`}
        style={{
          backgroundColor: headerBg,
          color: headerText,
          borderBottom: `3.5px solid ${accentTone}`,
        }}
      >
        <div className="flex items-center gap-3.5">
          {logoSrc ? (
            <img
              src={logoSrc}
              alt={shop?.shopName || 'Shop Logo'}
              className={`${isCompact ? 'h-14' : 'h-20'} w-auto rounded object-contain`}
            />
          ) : (
            <div
              className={`flex items-center justify-center rounded-lg font-black tracking-tight ${
                isCompact ? 'h-12 w-12 text-lg' : 'h-16 w-16 text-2xl'
              }`}
              style={{ backgroundColor: accentTone, color: '#FFFFFF' }}
            >
              {(shop?.shopName || 'MS').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <h1 className={`${isCompact ? 'text-base' : 'text-xl'} font-extrabold tracking-tight`}>
              {shop?.shopName || 'Mobile Shop'}
            </h1>
            {shop?.tagline && (
              <div
                className="text-[10px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: isBW ? '#4B5563' : isGold ? '#F3C962' : '#93C5FD' }}
              >
                {shop.tagline}
              </div>
            )}
          </div>
        </div>

        <div className="text-right leading-snug">
          <div
            className={`${isCompact ? 'text-xs' : 'text-sm'} font-extrabold tracking-wide`}
            style={{ color: isBW ? '#111827' : isGold ? '#F3C962' : '#93C5FD' }}
          >
            {shop?.proprietorName}
          </div>
          <div className={`text-[11px] ${isBW ? 'text-slate-700' : 'text-slate-300'}`}>{shop?.address}</div>
          <div className="mt-1.5 flex flex-wrap justify-end gap-1.5 text-[10.5px] font-semibold">
            <span
              className="rounded px-2 py-0.5 font-mono-num"
              style={{
                border: `1px solid ${isBW ? '#111827' : accentTone}`,
                backgroundColor: isBW ? '#FFFFFF' : 'rgba(255,255,255,0.08)',
              }}
            >
              Mob: +91 {shop?.phone}
            </span>
            {shop?.gstin && (
              <span
                className="rounded px-2 py-0.5 font-mono-num"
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
        className={`flex flex-wrap items-center justify-between gap-2 border-b ${isCompact ? 'px-4 py-2' : 'px-6 py-2.5'}`}
        style={{ backgroundColor: accentLight, borderColor: isBW ? '#111827' : '#E2E8F0' }}
      >
        <div className="flex items-center gap-2.5">
          <span className={`${isCompact ? 'text-xs' : 'text-sm'} font-extrabold tracking-wide text-slate-950`}>
            {invoice.isGstInvoice ? 'TAX INVOICE' : 'SALES INVOICE / CASH MEMO'}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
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
                : 'Udhar / Balance Due'}
          </span>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-slate-700">
          <span>
            Invoice: <strong className="font-mono-num text-slate-950">{invoice.invoiceNo}</strong>
          </span>
          <span>
            Date: <strong className="text-slate-950">{formattedDate}</strong>
          </span>
        </div>
      </div>

      {/* Main Body */}
      <div className={`space-y-3.5 ${isCompact ? 'p-3.5' : 'p-5'}`}>
        {/* Customer + Mobile Spec Cards */}
        <div className={`grid gap-3 ${primaryMobile ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
          <div className="overflow-hidden rounded-md border border-slate-300">
            <div
              className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider"
              style={{ backgroundColor: isBW ? '#F3F4F6' : '#0F172A', color: isBW ? '#111827' : '#FFFFFF' }}
            >
              Customer Details
            </div>
            <div className="space-y-1 p-2.5 text-[11.5px]">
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
                  <span className="text-slate-500">Buyer GSTIN</span>
                  <strong className="font-mono-num text-slate-900">{customer?.gstin || 'Unregistered (B2C)'}</strong>
                </div>
              )}
              {billedBy && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Billed By</span>
                  <span className="font-medium text-slate-700">{billedBy.name}</span>
                </div>
              )}
            </div>
          </div>

          {primaryMobile && (
            <div className="overflow-hidden rounded-md border border-slate-300">
              <div
                className="flex items-center justify-between px-3 py-1 text-[10px] font-bold uppercase tracking-wider"
                style={{ backgroundColor: isBW ? '#F3F4F6' : accentTone, color: isBW ? '#111827' : '#FFFFFF' }}
              >
                <span>Mobile Handset Details</span>
                {primaryMobile.meta?.warrantyMonths ? (
                  <span className="text-[9px] opacity-90">{primaryMobile.meta.warrantyMonths}M Warranty</span>
                ) : null}
              </div>
              <div className="space-y-1.5 p-2.5 text-[11.5px]">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  <div>
                    <span className="text-slate-500">Brand: </span>
                    <strong>{primaryMobile.meta?.brand || '-'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Model: </span>
                    <strong>{primaryMobile.meta?.model || '-'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Color: </span>
                    <strong>{primaryMobile.meta?.color || '-'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Variant: </span>
                    <strong>{primaryMobile.meta?.ramStorage || '-'}</strong>
                  </div>
                </div>
                {(primaryMobile.meta?.imei1 || primaryMobile.meta?.imei2) && (
                  <div className="grid grid-cols-2 gap-2 border-t border-dashed border-slate-300 pt-1.5">
                    <div className="rounded px-2 py-1" style={{ backgroundColor: accentLight }}>
                      <div className="text-[9px] font-bold uppercase text-slate-500">IMEI 1</div>
                      <div className="font-mono-num text-[11px] font-bold text-slate-950">
                        {primaryMobile.meta?.imei1 || '-'}
                      </div>
                    </div>
                    <div className="rounded px-2 py-1" style={{ backgroundColor: accentLight }}>
                      <div className="text-[9px] font-bold uppercase text-slate-500">IMEI 2</div>
                      <div className="font-mono-num text-[11px] font-bold text-slate-950">
                        {primaryMobile.meta?.imei2 || '-'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Line Items Table */}
        <div className="overflow-x-auto rounded-md border border-slate-300">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr
                style={{
                  backgroundColor: isBW ? '#F3F4F6' : headerBg,
                  color: isBW ? '#111827' : isGold ? '#F3C962' : '#FFFFFF',
                }}
              >
                <th className="w-8 px-2.5 py-2 text-center text-[10px] font-bold uppercase">#</th>
                <th className="px-2.5 py-2 text-[10px] font-bold uppercase">Item Description</th>
                {invoice.isGstInvoice && <th className="px-2 py-2 text-center text-[10px] font-bold uppercase">HSN</th>}
                <th className="w-12 px-2 py-2 text-center text-[10px] font-bold uppercase">Qty</th>
                <th className="px-2.5 py-2 text-right text-[10px] font-bold uppercase">
                  {invoice.isGstInvoice ? 'Taxable' : 'Rate (₹)'}
                </th>
                {invoice.isGstInvoice && (
                  <th className="px-2 py-2 text-right text-[10px] font-bold uppercase">GST</th>
                )}
                <th className="px-2.5 py-2 text-right text-[10px] font-bold uppercase">Amount (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.map((it, idx) => {
                const isExchange = it.itemKind === 'EXCHANGE_CREDIT';
                const taxAmt = it.cgstPaise + it.sgstPaise + it.igstPaise;
                return (
                  <tr key={idx} className={isExchange ? 'bg-emerald-50/70' : idx % 2 === 1 ? 'bg-slate-50/70' : ''}>
                    <td className="px-2.5 py-2 text-center font-mono-num text-slate-500">{idx + 1}</td>
                    <td className="px-2.5 py-2">
                      <div className={`font-semibold ${isExchange ? 'text-emerald-800' : 'text-slate-950'}`}>
                        {it.description}
                        {isExchange && (
                          <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-800">
                            Exchange
                          </span>
                        )}
                      </div>
                      {it.meta?.imei1 && (
                        <div className="font-mono-num text-[10px] text-slate-500">
                          IMEI 1: {it.meta.imei1}
                          {it.meta.imei2 ? ` | IMEI 2: ${it.meta.imei2}` : ''}
                        </div>
                      )}
                    </td>
                    {invoice.isGstInvoice && (
                      <td className="px-2 py-2 text-center font-mono-num text-slate-600">{it.hsnCode || '-'}</td>
                    )}
                    <td className="px-2 py-2 text-center font-mono-num">{it.qty}</td>
                    <td className={`px-2.5 py-2 text-right font-mono-num ${isExchange ? 'text-emerald-700' : ''}`}>
                      {formatINR(invoice.isGstInvoice && !isExchange ? it.taxablePaise : it.unitRatePaise, false)}
                    </td>
                    {invoice.isGstInvoice && (
                      <td className="px-2 py-2 text-right font-mono-num text-slate-600">
                        {isExchange ? '—' : `${formatINR(taxAmt, false)} (${it.gstRatePercent}%)`}
                      </td>
                    )}
                    <td
                      className={`px-2.5 py-2 text-right font-mono-num font-bold ${
                        isExchange ? 'text-emerald-700' : 'text-slate-950'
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

        {/* HSN Summary (when GST Enabled) */}
        {invoice.isGstInvoice && hsnRows.length > 0 && (
          <div className="overflow-x-auto rounded border border-slate-300 text-[10.5px]">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-100 font-bold text-slate-700">
                  <th className="px-2.5 py-1 text-left">HSN/SAC</th>
                  <th className="px-2 py-1 text-right">Taxable</th>
                  <th className="px-2 py-1 text-right">CGST</th>
                  <th className="px-2 py-1 text-right">SGST</th>
                  <th className="px-2 py-1 text-right">IGST</th>
                  <th className="px-2.5 py-1 text-right">Total Tax</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono-num">
                {hsnRows.map((h) => (
                  <tr key={`${h.hsn}-${h.rate}`}>
                    <td className="px-2.5 py-1 font-semibold">
                      {h.hsn} ({h.rate}%)
                    </td>
                    <td className="px-2 py-1 text-right">{formatINR(h.taxable, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.cgst, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.sgst, false)}</td>
                    <td className="px-2 py-1 text-right">{formatINR(h.igst, false)}</td>
                    <td className="px-2.5 py-1 text-right font-bold">{formatINR(h.totalTax, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Lower Split: Words + Payment/Udhar + QR | Totals + Signature */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-12">
          <div className="space-y-2.5 sm:col-span-7">
            <div
              className="rounded border border-slate-200 bg-slate-50 px-3 py-2"
              style={{ borderLeft: `3.5px solid ${accentTone}` }}
            >
              <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-500">Amount in Words</div>
              <div className="font-bold text-slate-900">{amountInIndianWords(invoice.grandTotalPaise)}</div>
            </div>

            <div className="rounded-md border border-slate-300 p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-700">
                <span>Payment &amp; Settlement</span>
                <span className="font-mono-num text-emerald-700">Paid: {formatINR(invoice.paidTotalPaise)}</span>
              </div>
              {payments.length > 0 ? (
                <div className="mb-2 flex flex-wrap gap-2 text-[11px]">
                  {payments.map((p, idx) => (
                    <span
                      key={idx}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-800"
                    >
                      {p.method}: <strong className="font-mono-num">{formatINR(p.amountPaise)}</strong>
                      {p.referenceNo ? <span className="ml-1 text-[10px] text-slate-500">({p.referenceNo})</span> : null}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="mb-2 text-[11px] text-slate-500">No upfront payment received (Credit / Udhar).</div>
              )}

              {invoice.balanceDuePaise > 0 ? (
                <div className="flex items-center justify-between rounded border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-amber-900">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase">Pending Udhar (Balance Due)</div>
                    {invoice.udharDueDate && <div className="text-[10px]">Due Date: {invoice.udharDueDate}</div>}
                  </div>
                  <div className="font-mono-num text-sm font-black">{formatINR(invoice.balanceDuePaise)}</div>
                </div>
              ) : (
                <div className="flex items-center justify-between rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                  <span>Settled in Full</span>
                  <span className="font-mono-num">Balance: ₹ 0.00</span>
                </div>
              )}
            </div>

            {qrSvgDataUrl && shop?.upiId && (
              <div
                className="flex items-center gap-3 rounded-md border p-2.5"
                style={{ borderColor: isBW ? '#374151' : '#BFDBFE', backgroundColor: accentLight }}
              >
                <img
                  src={qrSvgDataUrl}
                  alt="Shop UPI QR Code"
                  className={`${isCompact ? 'h-14 w-14' : 'h-18 w-18'} rounded border border-slate-300 bg-white p-0.5`}
                />
                <div className="text-[11px] leading-snug">
                  <div className="font-extrabold text-slate-950">
                    {qrMode === 'DYNAMIC_BALANCE' && invoice.balanceDuePaise > 0
                      ? `Scan & Pay Pending Balance (${formatINR(invoice.balanceDuePaise)})`
                      : `Scan & Pay via UPI — ${shop.shopName}`}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-600">
                    Works with PhonePe, Google Pay, Paytm &amp; BHIM UPI.
                  </div>
                  <div className="mt-1 inline-block rounded border border-slate-300 bg-white px-2 py-0.5 font-mono-num text-[10px] font-bold text-slate-800">
                    UPI: {shop.upiId}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2.5 sm:col-span-5">
            <div className="overflow-hidden rounded-md border border-slate-300">
              <div className="divide-y divide-slate-200 text-[11.5px]">
                <div className="flex justify-between px-3 py-1.5">
                  <span className="text-slate-600">{invoice.isGstInvoice ? 'Taxable Value' : 'Items Sub Total'}</span>
                  <strong className="font-mono-num">
                    {formatINR(invoice.isGstInvoice ? invoice.taxableTotalPaise : invoice.subtotalPaise)}
                  </strong>
                </div>
                {invoice.isGstInvoice && invoice.cgstPaise > 0 && (
                  <>
                    <div className="flex justify-between px-3 py-1.5">
                      <span className="text-slate-600">CGST</span>
                      <strong className="font-mono-num">{formatINR(invoice.cgstPaise)}</strong>
                    </div>
                    <div className="flex justify-between px-3 py-1.5">
                      <span className="text-slate-600">SGST</span>
                      <strong className="font-mono-num">{formatINR(invoice.sgstPaise)}</strong>
                    </div>
                  </>
                )}
                {invoice.isGstInvoice && invoice.igstPaise > 0 && (
                  <div className="flex justify-between px-3 py-1.5">
                    <span className="text-slate-600">IGST</span>
                    <strong className="font-mono-num">{formatINR(invoice.igstPaise)}</strong>
                  </div>
                )}
                {invoice.exchangeCreditPaise > 0 && (
                  <div className="flex justify-between px-3 py-1.5 text-emerald-700">
                    <span>Exchange Credit</span>
                    <strong className="font-mono-num">- {formatINR(invoice.exchangeCreditPaise)}</strong>
                  </div>
                )}
                {invoice.discountPaise > 0 && (
                  <div className="flex justify-between px-3 py-1.5">
                    <span className="text-slate-600">Discount</span>
                    <strong className="font-mono-num">- {formatINR(invoice.discountPaise)}</strong>
                  </div>
                )}
              </div>
              <div
                className="flex items-center justify-between px-3 py-2.5"
                style={{ backgroundColor: isBW ? '#111827' : headerBg, color: '#FFFFFF' }}
              >
                <span
                  className="text-xs font-extrabold uppercase tracking-wider"
                  style={{ color: isGold ? '#F3C962' : '#93C5FD' }}
                >
                  Grand Total
                </span>
                <span className="font-mono-num text-base font-black">{formatINR(invoice.grandTotalPaise)}</span>
              </div>
            </div>

            {/* Signature & Stamp Block (Auto Digital vs Manual Blank Mode!) */}
            <div
              className={`flex flex-1 flex-col items-center justify-between rounded-md p-3 text-center ${
                signMode === 'MANUAL' ? 'border-2 border-dashed border-slate-400 bg-white' : 'border border-slate-300 bg-white'
              }`}
            >
              <div className="text-[10.5px] font-extrabold uppercase tracking-wide text-slate-900">
                For {shop?.shopName || 'Mobile Shop'}
              </div>

              {signMode === 'DIGITAL' ? (
                <div className="relative my-2 flex h-14 w-full items-center justify-center">
                  <div
                    className="pointer-events-none select-none rounded border-2 px-3 py-1 text-[8.5px] font-black uppercase tracking-wider opacity-35"
                    style={{ borderColor: accentTone, color: accentTone, transform: 'rotate(-4deg)' }}
                  >
                    <div>FOR {shop?.shopName || 'SHOP'}</div>
                    <div className="text-[7px] font-bold">★ PROPRIETOR ★</div>
                  </div>
                  {signSrc && (
                    <img
                      src={signSrc}
                      alt="Authorized Signatory"
                      className={`absolute h-11 w-auto object-contain ${isBW ? 'grayscale contrast-150' : ''}`}
                    />
                  )}
                </div>
              ) : (
                <div className="my-2 flex h-14 items-center justify-center text-[10px] italic text-slate-400">
                  [ Manual Signature &amp; Shop Stamp ]
                </div>
              )}

              <div className="w-4/5 border-t border-slate-400 pt-1 text-[10px] font-bold text-slate-700">
                {shop?.proprietorName} — Authorized Signatory
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Terms & Footer */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-[10px] text-slate-600">
        <div className="max-w-[70%] leading-relaxed">
          <strong className="text-slate-900">Declaration &amp; Warranty: </strong>
          {shop?.declarationText}
        </div>
        <div className="text-right">
          <div className="border-t border-dashed border-slate-400 pt-1 font-bold text-slate-800">Customer Signature</div>
        </div>
      </div>

      <div
        className="flex items-center justify-between px-5 py-1.5 text-[10px] font-semibold"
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
