import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { amountInIndianWords, buildUpiUri, encodeQrSvg, formatINR } from '@pos/shared';
import {
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl, type InvoiceFullDTO } from '../lib/api';
import { triggerNativeOrWebPrint } from '../lib/externalShare';
import { InvoiceDocument } from '../components/InvoiceDocument';
import { ScaledInvoicePreview } from '../components/ScaledInvoicePreview';

export const PublicBillPage: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<InvoiceFullDTO | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'mobile' | 'sheet'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'sheet',
  );

  const cleanToken = useMemo(() => {
    try {
      return decodeURIComponent(token).replace(/[.,;!?]+$/, '').trim();
    } catch {
      return token.trim();
    }
  }, [token]);

  const loadBill = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<InvoiceFullDTO>(`/api/public/bill/${encodeURIComponent(cleanToken)}`);
      setData(res);
    } catch {
      setError('This digital bill link is invalid or no longer available.');
    } finally {
      setLoading(false);
    }
  }, [cleanToken]);

  useEffect(() => {
    void loadBill();
  }, [loadBill]);

  const upiInfo = useMemo(() => {
    if (!data?.shop?.upiId || data.invoice.qrMode === 'HIDDEN') return null;
    const isDynamic = data.invoice.qrMode === 'DYNAMIC_BALANCE';
    const amountPaise = isDynamic ? data.invoice.balanceDuePaise : 0;
    if (isDynamic && amountPaise <= 0) return null;
    const uri = buildUpiUri({
      upiId: data.shop.upiId,
      shopName: data.shop.shopName,
      amountPaise,
      note: data.invoice.invoiceNo,
    });
    return {
      uri,
      svg: encodeQrSvg(uri),
      amountPaise,
    };
  }, [data]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-[#090D16]">
        <div className="max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{error}</div>
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Please verify you opened the complete link sent on WhatsApp, or contact the shop if this invoice was voided.
          </p>
          <button
            type="button"
            onClick={() => void loadBill()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2.5 bg-slate-50 text-xs text-slate-500 dark:bg-[#090D16] dark:text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        <span>Loading digital invoice...</span>
      </div>
    );
  }

  const { invoice, customer, items, payments, shop } = data;
  const accent = invoice.primaryColor || '#1D4ED8';
  const effectivePaper = invoice.billTheme === 'compact-a5' ? 'A5' : invoice.paperSize;
  const logoSrc = resolveMediaUrl(shop?.logoUrl);
  const signSrc = resolveMediaUrl(shop?.signatureUrl);
  const primaryMobile = items.find((i) => i.itemKind === 'MOBILE');
  const formattedDate = new Date(invoice.billedAt).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  function handleDownloadPrint() {
    triggerNativeOrWebPrint(`${shop?.shopName || 'MobileShop'}-${invoice.invoiceNo}`, effectivePaper);
  }

  return (
    <div className="app-shell-print-reset min-h-screen bg-slate-100 px-3 py-4 dark:bg-[#090D16] sm:px-4 sm:py-6 print:bg-white print:p-0">
      {/* Top Action Bar & View Switcher (Mobile-First, Hidden in Print) */}
      <div className="no-print mx-auto mb-3.5 max-w-[210mm] space-y-2.5">
        <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-[#111827] sm:flex-row sm:items-center sm:justify-between sm:px-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {shop?.shopName || 'Digital Invoice'}
              </div>
              <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                {invoice.invoiceNo} • {formattedDate}
              </div>
            </div>
            <span
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                invoice.paymentStatus === 'PAID'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
              }`}
            >
              {invoice.paymentStatus === 'PAID' ? 'Paid' : 'Due'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Bill view mode"
              className="grid flex-1 grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-900 sm:flex-initial"
            >
              <button
                type="button"
                onClick={() => setViewMode('mobile')}
                className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  viewMode === 'mobile'
                    ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" /> Mobile View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('sheet')}
                className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  viewMode === 'sheet'
                    ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <FileText className="h-3.5 w-3.5" /> {effectivePaper} Sheet
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadPrint}
              style={{ backgroundColor: accent }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:brightness-105 active:scale-[0.985] sm:w-auto sm:py-2"
            >
              <Printer className="h-4 w-4" /> Download / Print PDF
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-[11.5px] leading-snug text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200">
          Please download and save your PDF copy within 30 days for warranty &amp; records. / कृपया 30 दिनों के अंदर अपना PDF बिल सेव कर लें।
        </div>
      </div>

      {/* MOBILE-FIRST CUSTOMER RECEIPT VIEW (Crisp single-column cards — zero squished tables!) */}
      {viewMode === 'mobile' && (
        <div className="no-print mx-auto max-w-lg space-y-3.5 pb-6">
          {/* Shop Brand & Hero Amount Card */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div
              className="px-4 py-4 text-white"
              style={{
                background: `linear-gradient(135deg, #0B1220 0%, ${accent} 140%)`,
              }}
            >
              <div className="flex items-center gap-3">
                {logoSrc ? (
                  <img src={logoSrc} alt={shop?.shopName || 'Shop Logo'} className="h-12 w-12 rounded-xl bg-white/10 object-contain p-1" />
                ) : (
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-base font-black text-white shadow-inner"
                    style={{ backgroundColor: accent }}
                  >
                    {(shop?.shopName || 'MS').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h1 className="truncate text-base font-extrabold tracking-tight">{shop?.shopName}</h1>
                  {shop?.tagline && (
                    <div className="truncate text-[10px] font-semibold uppercase tracking-widest text-blue-200">
                      {shop.tagline}
                    </div>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-200">
                    {shop?.phone && (
                      <a href={`tel:+91${shop.phone}`} className="inline-flex items-center gap-1 hover:underline">
                        <Phone className="h-3 w-3" /> +91 {shop.phone}
                      </a>
                    )}
                    {shop?.gstin && <span className="font-mono-num">GSTIN: {shop.gstin}</span>}
                  </div>
                </div>
              </div>
              {shop?.address && (
                <div className="mt-2.5 flex items-start gap-1.5 border-t border-white/15 pt-2 text-[11px] text-slate-200">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" />
                  <span>{shop.address}</span>
                </div>
              )}
            </div>

            {/* Grand Total & Status Strip */}
            <div className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {invoice.isGstInvoice ? 'Tax Invoice Total' : 'Bill Grand Total'}
                  </div>
                  <div className="mt-0.5 font-mono-num text-2xl font-black text-slate-950 dark:text-white">
                    {formatINR(invoice.grandTotalPaise)}
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    invoice.paymentStatus === 'PAID'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                  }`}
                >
                  {invoice.paymentStatus === 'PAID' ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <Clock className="h-3.5 w-3.5" />
                  )}
                  {invoice.paymentStatus === 'PAID' ? 'Paid in Full' : 'Balance Due'}
                </span>
              </div>

              <div className="mt-1 text-[11px] italic text-slate-500 dark:text-slate-400">
                {amountInIndianWords(invoice.grandTotalPaise)}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/70">
                  <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">Paid Amount</div>
                  <div className="mt-0.5 font-mono-num text-sm font-bold text-emerald-700 dark:text-emerald-400">
                    {formatINR(invoice.paidTotalPaise)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-slate-900/70">
                  <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                    {invoice.balanceDuePaise > 0 && invoice.udharDueDate ? `Due (${invoice.udharDueDate})` : 'Balance Due'}
                  </div>
                  <div
                    className={`mt-0.5 font-mono-num text-sm font-bold ${
                      invoice.balanceDuePaise > 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {formatINR(invoice.balanceDuePaise)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Customer & Smartphone IMEI Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Customer &amp; Invoice Details
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Customer</span>
                <strong className="text-right text-slate-900 dark:text-slate-100">{customer?.name || 'Walk-in'}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Mobile</span>
                <strong className="font-mono-num text-slate-900 dark:text-slate-100">+91 {customer?.phone}</strong>
              </div>
              {customer?.address && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Address</span>
                  <span className="text-right text-slate-700 dark:text-slate-300">{customer.address}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Invoice No</span>
                <strong className="font-mono-num text-slate-900 dark:text-slate-100">{invoice.invoiceNo}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Date</span>
                <span className="text-slate-700 dark:text-slate-300">{formattedDate}</span>
              </div>
            </div>

            {primaryMobile?.meta?.imei1 && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700/80 dark:bg-slate-900/70">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  <Smartphone className="h-3.5 w-3.5" /> Device &amp; IMEI
                </div>
                <div className="font-bold text-slate-950 dark:text-white">
                  {[primaryMobile.meta.brand, primaryMobile.meta.model].filter(Boolean).join(' ') || primaryMobile.description}
                </div>
                {(primaryMobile.meta.color || primaryMobile.meta.ramStorage) && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {[primaryMobile.meta.color, primaryMobile.meta.ramStorage].filter(Boolean).join(' • ')}
                  </div>
                )}
                <div className="mt-1.5 space-y-0.5 font-mono-num text-[11.5px] text-slate-800 dark:text-slate-200">
                  <div>IMEI 1: <strong>{primaryMobile.meta.imei1}</strong></div>
                  {primaryMobile.meta.imei2 && <div>IMEI 2: <strong>{primaryMobile.meta.imei2}</strong></div>}
                </div>
              </div>
            )}
          </div>

          {/* Itemized Bill Lines Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Items ({items.length})
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((it, idx) => (
                <div key={idx} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{it.description}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Qty {it.qty} × {formatINR(it.unitRatePaise)}
                      {invoice.isGstInvoice && it.hsnCode ? ` • HSN ${it.hsnCode}` : ''}
                    </div>
                  </div>
                  <div
                    className={`shrink-0 font-mono-num font-bold ${
                      it.itemKind === 'EXCHANGE_CREDIT'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-950 dark:text-white'
                    }`}
                  >
                    {it.itemKind === 'EXCHANGE_CREDIT' ? '-' : ''}
                    {formatINR(it.lineTotalPaise)}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-2 space-y-1 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Sub Total</span>
                <span className="font-mono-num">{formatINR(invoice.subtotalPaise)}</span>
              </div>
              {invoice.exchangeCreditPaise > 0 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Exchange Deduction</span>
                  <span className="font-mono-num">- {formatINR(invoice.exchangeCreditPaise)}</span>
                </div>
              )}
              {invoice.discountPaise > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Discount</span>
                  <span className="font-mono-num">- {formatINR(invoice.discountPaise)}</span>
                </div>
              )}
              {invoice.isGstInvoice && (
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>GST ({invoice.igstPaise > 0 ? 'IGST' : 'CGST + SGST'})</span>
                  <span className="font-mono-num">
                    {formatINR(invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 text-sm font-extrabold text-slate-950 dark:text-white">
                <span>Grand Total</span>
                <span className="font-mono-num">{formatINR(invoice.grandTotalPaise)}</span>
              </div>
            </div>

            {payments.length > 0 && (
              <div className="mt-3 border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
                <div className="mb-1 font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Payments</div>
                <div className="flex flex-wrap gap-1.5">
                  {payments.map((p, i) => (
                    <span
                      key={i}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono-num font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {p.method}: {formatINR(p.amountPaise)}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 1-Tap UPI Pay & QR Card (When Shop UPI Configured) */}
          {upiInfo && (
            <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div
                className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 bg-white p-1"
                dangerouslySetInnerHTML={{ __html: upiInfo.svg }}
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  {upiInfo.amountPaise > 0 ? `Pay Balance ${formatINR(upiInfo.amountPaise)} via UPI` : 'Shop UPI QR'}
                </div>
                <div className="truncate font-mono-num text-[11px] text-slate-500 dark:text-slate-400">{shop?.upiId}</div>
                <a
                  href={upiInfo.uri}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <Wallet className="h-3.5 w-3.5" /> Pay Now via UPI App
                </a>
              </div>
            </div>
          )}

          {/* Terms & Authorized Signatory */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            {shop?.declarationText && (
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{shop.declarationText}</p>
            )}
            <div className="mt-3 flex items-end justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" /> Verified Digital Bill
              </span>
              <div className="mr-2 flex flex-col items-center text-center">
                {invoice.signMode === 'DIGITAL' ? (
                  <div
                    className="relative w-[152px] overflow-visible rounded bg-white px-2.5 py-1.5 text-center"
                    style={{
                      border: '1.5px solid #1E3A8A',
                      color: '#1E3A8A',
                      boxShadow: 'inset 0 0 0 1px #1E3A8A40',
                      transform: 'rotate(-1.5deg)',
                    }}
                  >
                    <div className="truncate text-[8px] font-black uppercase tracking-[0.06em]">
                      For {shop?.shopName}
                    </div>
                    <div className="relative my-0.5 flex h-[32px] w-full items-end justify-center">
                      <div className="w-[94%] border-b border-[#1E3A8A]/70" />
                      {signSrc && (
                        <img
                          src={signSrc}
                          alt="Authorized Signatory"
                          className="pointer-events-none absolute bottom-[2px] h-[32px] w-auto max-w-none object-contain mix-blend-multiply"
                          style={{ transform: 'translateX(24px) rotate(-1.5deg)' }}
                        />
                      )}
                    </div>
                    <div className="text-[7.5px] font-black uppercase tracking-[0.16em]">PROPRIETOR</div>
                  </div>
                ) : (
                  <div className="w-full min-w-[130px] border-t border-slate-400 pt-1 text-[10.5px] font-bold text-slate-900 dark:border-slate-600 dark:text-slate-100">
                    For {shop?.shopName}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FULL PRINT SHEET VIEW (Scaled cleanly on narrow screens; ALWAYS rendered in @media print!) */}
      <div className={viewMode === 'mobile' ? 'hidden print:block' : 'block'}>
        <ScaledInvoicePreview paperSize={effectivePaper}>
          <InvoiceDocument data={data} />
        </ScaledInvoicePreview>
      </div>
    </div>
  );
};
