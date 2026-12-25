import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Printer, RefreshCw } from 'lucide-react';
import { apiFetch, type InvoiceFullDTO } from '../lib/api';
import { triggerNativeOrWebPrint } from '../lib/externalShare';
import { InvoiceDocument } from '../components/InvoiceDocument';

export const PublicBillPage: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<InvoiceFullDTO | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const cleanToken = React.useMemo(() => {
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

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-[#090D16]">
        <div className="max-w-sm space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">{error}</div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Please verify you opened the complete link sent on WhatsApp, or contact the shop if this invoice was voided.
          </p>
          <button
            type="button"
            onClick={() => void loadBill()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-slate-50 text-xs text-slate-500 dark:bg-[#090D16] dark:text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
        <span>Loading digital invoice...</span>
      </div>
    );
  }

  return (
    <div className="app-shell-print-reset min-h-screen bg-slate-100 px-3 py-6 dark:bg-[#090D16] print:bg-white print:p-0">
      <div className="no-print mx-auto mb-3 max-w-[210mm] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">{data.shop?.shopName} — Digital Invoice</div>
            <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">{data.invoice.invoiceNo}</div>
          </div>
          <button
            type="button"
            onClick={() =>
              triggerNativeOrWebPrint(
                `${data.shop?.shopName || 'MobileShop'}-${data.invoice.invoiceNo}`,
                data.invoice.paperSize,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Printer className="h-3.5 w-3.5" /> Download / Print PDF
          </button>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-[11px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/50 dark:text-amber-200">
          Please download and save your PDF copy within 30 days for warranty &amp; records. / कृपया 30 दिनों के अंदर अपना PDF बिल सेव कर लें।
        </div>
      </div>
      <InvoiceDocument data={data} />
    </div>
  );
};
