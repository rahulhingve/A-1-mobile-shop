import React, { useEffect, useState } from 'react';
import {
  buildInvoiceWhatsAppMessage,
  buildWhatsAppUrl,
  formatINR,
  type BillTheme,
  type PaperSize,
  type QrMode,
  type SignMode,
} from '@pos/shared';
import { Check, Eye, MessageCircle, Printer, Trash2, X } from 'lucide-react';
import {
  apiFetch,
  type InvoiceFullDTO,
  type InvoiceSummaryDTO,
  type PrintQueueJobDTO,
  type SessionUser,
} from '../lib/api';
import { InvoiceDocument } from '../components/InvoiceDocument';

interface Props {
  user: SessionUser;
  initialOpenInvoiceId?: string | null;
  onClearInitialInvoice?: () => void;
}

export const InvoicesAndPrintQueuePage: React.FC<Props> = ({
  user,
  initialOpenInvoiceId,
  onClearInitialInvoice,
}) => {
  const [subTab, setSubTab] = useState<'ALL' | 'PRINT_QUEUE'>('ALL');
  const [invoices, setInvoices] = useState<InvoiceSummaryDTO[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintQueueJobDTO[]>([]);
  const [activeBill, setActiveBill] = useState<InvoiceFullDTO | null>(null);
  const [activePrintJobId, setActivePrintJobId] = useState<string | null>(null);

  // Live preview overrides (switch themes/sign/QR on the fly before printing!)
  const [previewTheme, setPreviewTheme] = useState<BillTheme>('modern-blue');
  const [previewPaper, setPreviewPaper] = useState<PaperSize>('A4');
  const [previewSign, setPreviewSign] = useState<SignMode>('DIGITAL');
  const [previewQr, setPreviewQr] = useState<QrMode>('DYNAMIC_BALANCE');
  const [previewColor, setPreviewColor] = useState('#1D4ED8');

  async function refresh() {
    try {
      const [invRes, pqRes] = await Promise.all([
        apiFetch<{ invoices: InvoiceSummaryDTO[] }>('/api/invoices'),
        apiFetch<{ jobs: PrintQueueJobDTO[] }>('/api/print-queue'),
      ]);
      setInvoices(invRes.invoices);
      setPrintJobs(pqRes.jobs);
    } catch {
      // Offline fallback handled cleanly
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function openInvoice(id: string, printJobId: string | null = null) {
    try {
      const full = await apiFetch<InvoiceFullDTO>(`/api/invoices/${id}`);
      setActiveBill(full);
      setActivePrintJobId(printJobId);
      setPreviewTheme(full.invoice.billTheme);
      setPreviewPaper(full.invoice.paperSize);
      setPreviewSign(full.invoice.signMode);
      setPreviewQr(full.invoice.qrMode);
      setPreviewColor(full.invoice.primaryColor || '#1D4ED8');
    } catch {
      // Ignore error
    }
  }

  useEffect(() => {
    if (initialOpenInvoiceId) {
      void openInvoice(initialOpenInvoiceId);
      onClearInitialInvoice?.();
    }
  }, [initialOpenInvoiceId, onClearInitialInvoice]);

  async function handlePrintNow() {
    // Ensure @page size rule is flushed before opening print dialog
    const styleId = 'pos-dynamic-page-size-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    const effectivePaper = previewTheme === 'compact-a5' ? 'A5' : previewPaper;
    styleEl.textContent =
      effectivePaper === 'A5'
        ? '@page { size: A5 portrait; margin: 5mm; }'
        : '@page { size: A4 portrait; margin: 6mm; }';

    window.print();
    if (activePrintJobId) {
      await apiFetch(`/api/print-queue/${activePrintJobId}/mark-printed`, { method: 'POST' }).catch(() => {});
      setActivePrintJobId(null);
      await refresh();
    }
  }

  function handleWhatsAppShare(full: InvoiceFullDTO) {
    const phone = full.customer?.phone || '';
    const token = full.invoice.publicShareToken;
    const publicBillUrl = token ? `${window.location.origin}/bill/${token}` : undefined;
    const msg = buildInvoiceWhatsAppMessage({
      shopName: full.shop?.shopName || 'Mobile Shop',
      customerName: full.customer?.name || 'Customer',
      invoiceNo: full.invoice.invoiceNo,
      grandTotalFormatted: formatINR(full.invoice.grandTotalPaise),
      paidFormatted: formatINR(full.invoice.paidTotalPaise),
      balanceFormatted: formatINR(full.invoice.balanceDuePaise),
      balanceDuePaise: full.invoice.balanceDuePaise,
      dueDate: full.invoice.udharDueDate || undefined,
      publicBillUrl,
    });
    window.open(buildWhatsAppUrl(phone, msg), '_blank', 'noopener,noreferrer');
  }

  async function handleVoid(id: string) {
    if (!window.confirm('Void this invoice and restore stock back to inventory?')) return;
    await apiFetch(`/api/invoices/${id}/void`, { method: 'POST' });
    setActiveBill(null);
    await refresh();
  }

  const pendingPrints = printJobs.filter((j) => j.status === 'PENDING').length;

  return (
    <div className="space-y-5 print:space-y-0">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Invoices &amp; Shop Print Queue</h2>
          <p className="text-xs text-slate-500">Reprint bills in any theme, share on WhatsApp, or print remote owner bills.</p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          <button
            onClick={() => setSubTab('ALL')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold ${
              subTab === 'ALL' ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            All Bills ({invoices.length})
          </button>
          <button
            onClick={() => setSubTab('PRINT_QUEUE')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold ${
              subTab === 'PRINT_QUEUE' ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            Live Print Queue
            {pendingPrints > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {pendingPrints}
              </span>
            )}
          </button>
        </div>
      </div>

      {subTab === 'ALL' ? (
        <div className="no-print overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Udhar Due</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-mono-num font-bold text-slate-950">{inv.invoiceNo}</div>
                    <div className="text-[11px] text-slate-500">{inv.billedAt.slice(0, 10)}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{inv.customerName}</div>
                    <div className="font-mono-num text-[11px] text-slate-500">{inv.customerPhone}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        inv.paymentStatus === 'PAID'
                          ? 'bg-emerald-50 text-emerald-700'
                          : inv.paymentStatus === 'VOID'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {inv.paymentStatus}
                    </span>
                    <span className="ml-1.5 text-[10.5px] text-slate-500">{inv.isGstInvoice ? 'GST' : 'Cash Memo'}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950">
                    {formatINR(inv.grandTotalPaise)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold text-amber-700">
                    {inv.balanceDuePaise > 0 ? formatINR(inv.balanceDuePaise) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => openInvoice(inv.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" /> View / Print
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="no-print space-y-2.5">
          {printJobs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-400">
              No remote print jobs yet. When the Owner creates a bill remotely with &quot;Send to Shop PC Print Queue&quot;, it appears here instantly.
            </div>
          ) : (
            printJobs.map((job) => (
              <div
                key={job.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4 ${
                  job.status === 'PENDING' ? 'border-amber-300' : 'border-slate-200 opacity-75'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-sm font-bold text-slate-950">{job.invoiceNo}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        job.status === 'PENDING' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {job.status}
                    </span>
                    <span className="text-xs text-slate-500">({job.paperSize})</span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    Customer: <strong>{job.customerName}</strong> • Total:{' '}
                    <strong className="font-mono-num">{formatINR(job.grandTotalPaise)}</strong> • Sent by {job.requestedByName}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => openInvoice(job.invoiceId, job.id)}
                    className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
                  >
                    <Printer className="h-3.5 w-3.5" /> Open &amp; Print
                  </button>
                  {job.status === 'PENDING' && (
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/print-queue/${job.id}/mark-printed`, { method: 'POST' });
                        await refresh();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                    >
                      <Check className="h-3.5 w-3.5" /> Mark Done
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* LIVE PRINT & WHATSAPP PREVIEW MODAL */}
      {activeBill && (
        <div className="print-only-container fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-[1px]">
          <div className="no-print mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-lg">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={previewTheme}
                onChange={(e) => {
                  const t = e.target.value as BillTheme;
                  setPreviewTheme(t);
                  if (t === 'compact-a5') setPreviewPaper('A5');
                }}
                className="rounded border border-slate-300 px-2 py-1 font-semibold"
              >
                <option value="modern-blue">Modern Tech</option>
                <option value="royal-gold">Royal Black-Gold</option>
                <option value="bw-inksaver">B&amp;W Ink-Saver</option>
                <option value="compact-a5">Compact A5</option>
              </select>
              <select
                value={previewPaper}
                onChange={(e) => {
                  const p = e.target.value as PaperSize;
                  setPreviewPaper(p);
                  if (p === 'A4' && previewTheme === 'compact-a5') setPreviewTheme('modern-blue');
                }}
                className="rounded border border-slate-300 px-2 py-1 font-semibold"
              >
                <option value="A4">A4 (210×297mm)</option>
                <option value="A5">A5 (148×210mm)</option>
              </select>
              <select
                value={previewSign}
                onChange={(e) => setPreviewSign(e.target.value as SignMode)}
                className="rounded border border-slate-300 px-2 py-1"
              >
                <option value="DIGITAL">Digital Sign</option>
                <option value="MANUAL">Manual Sign</option>
              </select>
              <select
                value={previewQr}
                onChange={(e) => setPreviewQr(e.target.value as QrMode)}
                className="rounded border border-slate-300 px-2 py-1"
              >
                <option value="DYNAMIC_BALANCE">Balance QR</option>
                <option value="STATIC_SHOP">Shop QR</option>
                <option value="HIDDEN">Hide QR</option>
              </select>
              <input
                type="color"
                value={previewColor}
                onChange={(e) => setPreviewColor(e.target.value)}
                title="Primary accent color"
                className="h-7 w-7 cursor-pointer rounded border border-slate-300"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleWhatsAppShare(activeBill)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp Share
              </button>
              <button
                onClick={handlePrintNow}
                className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                <Printer className="h-3.5 w-3.5" /> Print / Save PDF
              </button>
              {user.role === 'OWNER' && activeBill.invoice.id && activeBill.invoice.paymentStatus !== 'VOID' && (
                <button
                  onClick={() => handleVoid(activeBill.invoice.id!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  title="Void Invoice & Restore Stock"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Void
                </button>
              )}
              <button
                onClick={() => setActiveBill(null)}
                className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <InvoiceDocument
            data={activeBill}
            overrideTheme={previewTheme}
            overridePaperSize={previewPaper}
            overrideSignMode={previewSign}
            overrideQrMode={previewQr}
            overridePrimaryColor={previewColor}
          />
        </div>
      )}
    </div>
  );
};
