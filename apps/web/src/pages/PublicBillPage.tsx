import React, { useEffect, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { apiFetch, type InvoiceFullDTO } from '../lib/api';
import { InvoiceDocument } from '../components/InvoiceDocument';

export const PublicBillPage: React.FC<{ token: string }> = ({ token }) => {
  const [data, setData] = useState<InvoiceFullDTO | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<InvoiceFullDTO>(`/api/public/bill/${encodeURIComponent(token)}`)
      .then(setData)
      .catch(() => setError('This digital bill link is invalid or no longer available.'));
  }, [token]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-[#090D16]">
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600 shadow-sm dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 bg-slate-50 text-xs text-slate-500 dark:bg-[#090D16] dark:text-slate-400">
        <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
        <span>Loading digital invoice...</span>
      </div>
    );
  }

  return (
    <div className="app-shell-print-reset min-h-screen bg-slate-100 px-3 py-6 dark:bg-[#090D16] print:bg-white print:p-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <div className="text-sm font-bold text-slate-900 dark:text-white">{data.shop?.shopName} — Digital Invoice</div>
          <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">{data.invoice.invoiceNo}</div>
        </div>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          <Printer className="h-3.5 w-3.5" /> Print / Save PDF
        </button>
      </div>
      <InvoiceDocument data={data} />
    </div>
  );
};
