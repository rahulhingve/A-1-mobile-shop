import React, { useCallback, useEffect, useState } from 'react';
import {
  buildInvoiceWhatsAppMessage,
  formatINR,
  type BillTheme,
  type PaperSize,
  type QrMode,
  type SignMode,
} from '@pos/shared';
import { Check, Copy, Eye, Loader2, MessageCircle, Printer, Share2, Trash2, X } from 'lucide-react';
import {
  apiFetch,
  type InvoiceFullDTO,
  type InvoiceSummaryDTO,
  type PrintQueueJobDTO,
  type SessionUser,
} from '../lib/api';
import { getMemoryCache, invalidateMemoryCache, readSwrCache, writeSwrCache } from '../lib/cache';
import {
  buildPublicBillUrl,
  copyTextToClipboard,
  shareMessageNatively,
  shareToWhatsApp,
  triggerNativeOrWebPrint,
} from '../lib/externalShare';
import { InvoiceDocument } from '../components/InvoiceDocument';
import { ScaledInvoicePreview } from '../components/ScaledInvoicePreview';
import { ActionButton, TableSkeleton, useToast } from '../components/UiPrimitives';

interface Props {
  user: SessionUser;
  initialOpenInvoiceId?: string | null;
  initialOpenFullInvoice?: InvoiceFullDTO | null;
  onClearInitialInvoice?: () => void;
}

export const InvoicesAndPrintQueuePage: React.FC<Props> = ({
  user,
  initialOpenInvoiceId,
  initialOpenFullInvoice,
  onClearInitialInvoice,
}) => {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'ALL' | 'PRINT_QUEUE'>('ALL');
  const [invoices, setInvoices] = useState<InvoiceSummaryDTO[]>(
    () => getMemoryCache<InvoiceSummaryDTO[]>('invoices_list') ?? [],
  );
  const [printJobs, setPrintJobs] = useState<PrintQueueJobDTO[]>(
    () => getMemoryCache<PrintQueueJobDTO[]>('print_jobs_list') ?? [],
  );
  const [loadingList, setLoadingList] = useState(() => !getMemoryCache<InvoiceSummaryDTO[]>('invoices_list'));
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [markingJobId, setMarkingJobId] = useState<string | null>(null);
  const [activeBill, setActiveBill] = useState<InvoiceFullDTO | null>(null);
  const [activePrintJobId, setActivePrintJobId] = useState<string | null>(null);

  // Live preview overrides (switch themes/sign/QR on the fly before printing!)
  const [previewTheme, setPreviewTheme] = useState<BillTheme>('modern-blue');
  const [previewPaper, setPreviewPaper] = useState<PaperSize>('A4');
  const [previewSign, setPreviewSign] = useState<SignMode>('DIGITAL');
  const [previewQr, setPreviewQr] = useState<QrMode>('DYNAMIC_BALANCE');
  const [previewColor, setPreviewColor] = useState('#1D4ED8');

  const applyActiveBill = useCallback((full: InvoiceFullDTO, printJobId: string | null = null) => {
    setActiveBill(full);
    setActivePrintJobId(printJobId);
    setPreviewTheme(full.invoice.billTheme);
    setPreviewPaper(full.invoice.paperSize);
    setPreviewSign(full.invoice.signMode);
    setPreviewQr(full.invoice.qrMode);
    setPreviewColor(full.invoice.primaryColor || '#1D4ED8');
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [invRes, pqRes] = await Promise.all([
        apiFetch<{ invoices: InvoiceSummaryDTO[] }>('/api/invoices'),
        apiFetch<{ jobs: PrintQueueJobDTO[] }>('/api/print-queue'),
      ]);
      setInvoices(invRes.invoices);
      setPrintJobs(pqRes.jobs);
      writeSwrCache('invoices_list', invRes.invoices);
      writeSwrCache('print_jobs_list', pqRes.jobs);
    } catch {
      const ci = await readSwrCache<InvoiceSummaryDTO[]>('invoices_list');
      const cp = await readSwrCache<PrintQueueJobDTO[]>('print_jobs_list');
      if (ci) setInvoices(ci);
      if (cp) setPrintJobs(cp);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openInvoice = useCallback(
    async (id: string, printJobId: string | null = null) => {
      setOpeningId(id);
      try {
        const full = await apiFetch<InvoiceFullDTO>(`/api/invoices/${id}`);
        applyActiveBill(full, printJobId);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not open invoice.');
      } finally {
        setOpeningId(null);
      }
    },
    [applyActiveBill, toast],
  );

  // Instant 0ms modal open when handed directly from BillingPosPage!
  useEffect(() => {
    if (initialOpenFullInvoice) {
      applyActiveBill(initialOpenFullInvoice);
      onClearInitialInvoice?.();
      return;
    }
    if (initialOpenInvoiceId) {
      void openInvoice(initialOpenInvoiceId);
      onClearInitialInvoice?.();
    }
  }, [initialOpenFullInvoice, initialOpenInvoiceId, applyActiveBill, openInvoice, onClearInitialInvoice]);

  function composeBillMessage(full: InvoiceFullDTO): string {
    const publicBillUrl = buildPublicBillUrl(full.invoice.publicShareToken);
    return buildInvoiceWhatsAppMessage({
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
  }

  async function handlePrintNow() {
    const effectivePaper = previewTheme === 'compact-a5' ? 'A5' : previewPaper;
    const jobName = activeBill
      ? `${activeBill.shop?.shopName || 'MobileShop'}-${activeBill.invoice.invoiceNo}`
      : 'Mobile-Shop-POS-Invoice';
    const mode = triggerNativeOrWebPrint(jobName, effectivePaper);
    if (mode === 'android-print') {
      toast.info(`Opening Android Print / Save PDF (${effectivePaper})...`);
    }
    if (activePrintJobId) {
      await apiFetch(`/api/print-queue/${activePrintJobId}/mark-printed`, { method: 'POST' }).catch(() => {});
      setActivePrintJobId(null);
      await refresh();
    }
  }

  async function handleWhatsAppShare(full: InvoiceFullDTO) {
    const phone = full.customer?.phone || '';
    const msg = composeBillMessage(full);
    const res = await shareToWhatsApp(phone, msg);
    if (res.ok) {
      toast.success('Opening WhatsApp with bill summary & digital link...');
    } else if (res.copiedFallback) {
      toast.info('Could not open WhatsApp directly — bill message copied to clipboard!');
    } else {
      toast.error('Unable to launch WhatsApp on this device. Use Copy Msg button.');
    }
  }

  async function handleCopyMessage(full: InvoiceFullDTO) {
    const ok = await copyTextToClipboard(composeBillMessage(full));
    if (ok) toast.success('Bill message & public link copied!');
    else toast.error('Clipboard copy unavailable on this device.');
  }

  async function handleNativeShare(full: InvoiceFullDTO) {
    const result = await shareMessageNatively(
      `Bill ${full.invoice.invoiceNo} — ${full.shop?.shopName || 'Mobile Shop'}`,
      composeBillMessage(full),
    );
    if (result === 'copied') toast.success('Bill message copied to clipboard!');
    else if (result === 'failed') toast.error('Share unavailable on this device.');
  }

  async function handleVoid(id: string) {
    if (voiding || !window.confirm('Void this invoice and restore stock back to inventory?')) return;
    setVoiding(true);
    try {
      await apiFetch(`/api/invoices/${id}/void`, { method: 'POST' });
      setActiveBill(null);
      invalidateMemoryCache('customers_list', 'dashboard_stats', 'inventory_units', 'inventory_accessories', 'inventory_sold');
      toast.success('Invoice voided and stock restored.');
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not void invoice.');
    } finally {
      setVoiding(false);
    }
  }

  const pendingPrints = printJobs.filter((j) => j.status === 'PENDING').length;

  return (
    <div className="space-y-5 print:space-y-0">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Invoices &amp; Shop Print Queue</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reprint bills in any theme, share on WhatsApp, or print remote owner bills.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#111827]">
          <button
            type="button"
            onClick={() => setSubTab('ALL')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === 'ALL'
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            All Bills ({invoices.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('PRINT_QUEUE')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === 'PRINT_QUEUE'
                ? 'bg-slate-900 text-white dark:bg-blue-600'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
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
        loadingList && invoices.length === 0 ? (
          <div className="no-print">
            <TableSkeleton rows={5} cols={5} />
          </div>
        ) : (
          <div className="no-print overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Udhar Due</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {invoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      No bills generated yet. Create your first bill from the New Bill tab.
                    </td>
                  </tr>
                ) : (
                  invoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-mono-num font-bold text-slate-950 dark:text-white">{inv.invoiceNo}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{inv.billedAt.slice(0, 10)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{inv.customerName}</div>
                        <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                          {inv.customerPhone}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            inv.paymentStatus === 'PAID'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                              : inv.paymentStatus === 'VOID'
                                ? 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}
                        >
                          {inv.paymentStatus}
                        </span>
                        <span className="ml-1.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                          {inv.isGstInvoice ? 'GST' : 'Cash Memo'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950 dark:text-white">
                        {formatINR(inv.grandTotalPaise)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-amber-700 dark:text-amber-400">
                        {inv.balanceDuePaise > 0 ? formatINR(inv.balanceDuePaise) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={openingId === inv.id}
                          onClick={() => void openInvoice(inv.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          {openingId === inv.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          {openingId === inv.id ? 'Opening...' : 'View / Print'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="no-print space-y-2.5">
          {printJobs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-500">
              No remote print jobs yet. When the Owner creates a bill remotely with &quot;Send to Shop PC Print Queue&quot;,
              it appears here instantly.
            </div>
          ) : (
            printJobs.map((job) => (
              <div
                key={job.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-4 dark:bg-[#111827] ${
                  job.status === 'PENDING'
                    ? 'border-amber-300 dark:border-amber-500/40'
                    : 'border-slate-200 opacity-75 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-sm font-bold text-slate-950 dark:text-white">{job.invoiceNo}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        job.status === 'PENDING'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      }`}
                    >
                      {job.status}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">({job.paperSize})</span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                    Customer: <strong className="text-slate-900 dark:text-slate-100">{job.customerName}</strong> • Total:{' '}
                    <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                      {formatINR(job.grandTotalPaise)}
                    </strong>{' '}
                    • Sent by {job.requestedByName}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <ActionButton
                    loading={openingId === job.invoiceId}
                    onClick={() => void openInvoice(job.invoiceId, job.id)}
                    icon={<Printer className="h-3.5 w-3.5" />}
                    className="px-3.5 py-2 text-xs"
                  >
                    Open &amp; Print
                  </ActionButton>
                  {job.status === 'PENDING' && (
                    <ActionButton
                      variant="secondary"
                      loading={markingJobId === job.id}
                      onClick={async () => {
                        setMarkingJobId(job.id);
                        try {
                          await apiFetch(`/api/print-queue/${job.id}/mark-printed`, { method: 'POST' });
                          toast.success('Print job marked completed.');
                          await refresh();
                        } finally {
                          setMarkingJobId(null);
                        }
                      }}
                      icon={<Check className="h-3.5 w-3.5" />}
                      className="px-3 py-2 text-xs"
                    >
                      Mark Done
                    </ActionButton>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* LIVE PRINT & WHATSAPP PREVIEW MODAL (Invoice paper stays strictly light/print-safe!) */}
      {activeBill && (
        <div className="print-only-container fixed inset-0 z-50 overflow-y-auto bg-slate-950/70 p-3 backdrop-blur-[2px] sm:p-4">
          <div className="no-print mx-auto mb-3 flex max-w-[210mm] flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-lg dark:border-slate-700 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={previewTheme}
                onChange={(e) => {
                  const t = e.target.value as BillTheme;
                  setPreviewTheme(t);
                  if (t === 'compact-a5') setPreviewPaper('A5');
                }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="A4">A4 (210×297mm)</option>
                <option value="A5">A5 (148×210mm)</option>
              </select>
              <select
                value={previewSign}
                onChange={(e) => setPreviewSign(e.target.value as SignMode)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                <option value="DIGITAL">Digital Sign</option>
                <option value="MANUAL">Manual Sign</option>
              </select>
              <select
                value={previewQr}
                onChange={(e) => setPreviewQr(e.target.value as QrMode)}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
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
                className="h-7 w-7 cursor-pointer rounded border border-slate-300 bg-white dark:border-slate-700"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleWhatsAppShare(activeBill)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 active:scale-95"
              >
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp Share
              </button>
              <button
                type="button"
                onClick={() => void handleCopyMessage(activeBill)}
                title="Copy WhatsApp bill message & link"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
              <button
                type="button"
                onClick={() => void handleNativeShare(activeBill)}
                title="Share via system apps"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Share2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handlePrintNow()}
                className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                <Printer className="h-3.5 w-3.5" /> Print / PDF
              </button>
              {user.role === 'OWNER' && activeBill.invoice.id && activeBill.invoice.paymentStatus !== 'VOID' && (
                <ActionButton
                  variant="danger"
                  loading={voiding}
                  onClick={() => void handleVoid(activeBill.invoice.id!)}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  className="px-2.5 py-1.5 text-xs"
                  title="Void Invoice & Restore Stock"
                >
                  Void
                </ActionButton>
              )}
              <button
                type="button"
                onClick={() => setActiveBill(null)}
                aria-label="Close invoice preview"
                className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <ScaledInvoicePreview paperSize={previewTheme === 'compact-a5' ? 'A5' : previewPaper}>
            <InvoiceDocument
              data={activeBill}
              overrideTheme={previewTheme}
              overridePaperSize={previewPaper}
              overrideSignMode={previewSign}
              overrideQrMode={previewQr}
              overridePrimaryColor={previewColor}
            />
          </ScaledInvoicePreview>
        </div>
      )}
    </div>
  );
};
