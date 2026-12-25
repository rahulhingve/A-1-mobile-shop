import React, { useCallback, useEffect, useState } from 'react';
import { formatINR, rupeesToPaise } from '@pos/shared';
import { Copy, IndianRupee, Loader2, MessageCircle, Plus, Wrench } from 'lucide-react';
import { apiFetch, type CustomerSummaryDTO, type RepairJobDTO, type ShopSettingsDTO } from '../lib/api';
import { getMemoryCache, readSwrCache, writeSwrCache } from '../lib/cache';
import { copyTextToClipboard, shareToWhatsApp } from '../lib/externalShare';
import { ActionButton, TableSkeleton, useToast } from '../components/UiPrimitives';

interface LedgerResponse {
  customer: { id: string; name: string; phone: string; address: string };
  totalDuePaise: number;
  invoices: Array<{ id: string; invoiceNo: string; grandTotalPaise: number; balanceDuePaise: number; paymentStatus: string; udharDueDate: string }>;
  payments: Array<{ id: string; method: string; amountPaise: number; referenceNo: string; paidAt: string }>;
  emiPlans: Array<{
    id: string;
    principalPaise: number;
    installmentCount: number;
    installments: Array<{ id: string; installmentNo: number; dueDate: string; amountDuePaise: number; amountPaidPaise: number; status: string }>;
  }>;
}

const INPUT_XS =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const INPUT_SM =
  'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export const KhataPage: React.FC<{ settings: ShopSettingsDTO }> = ({ settings }) => {
  const toast = useToast();
  const [customers, setCustomers] = useState<CustomerSummaryDTO[]>(
    () => getMemoryCache<CustomerSummaryDTO[]>('customers_list') ?? [],
  );
  const [loadingList, setLoadingList] = useState(() => !getMemoryCache<CustomerSummaryDTO[]>('customers_list'));
  const [onlyDue, setOnlyDue] = useState(true);
  const [selected, setSelected] = useState<LedgerResponse | null>(null);
  const [loadingLedgerId, setLoadingLedgerId] = useState<string | null>(null);
  const [recordingPay, setRecordingPay] = useState(false);
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'UPI' | 'CARD'>('UPI');
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payRef, setPayRef] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await apiFetch<{ customers: CustomerSummaryDTO[] }>('/api/customers');
      setCustomers(res.customers);
      writeSwrCache('customers_list', res.customers);
    } catch {
      const cached = await readSwrCache<CustomerSummaryDTO[]>('customers_list');
      if (cached) setCustomers(cached);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function openLedger(id: string) {
    setError('');
    setLoadingLedgerId(id);
    try {
      const res = await apiFetch<LedgerResponse>(`/api/customers/${id}/ledger`);
      setSelected(res);
      const firstDue = res.invoices.find((i) => i.balanceDuePaise > 0);
      setPayInvoiceId(firstDue?.id ?? '');
      setPayAmountRupees(firstDue ? String((firstDue.balanceDuePaise / 100).toFixed(2)) : '');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to open ledger');
    } finally {
      setLoadingLedgerId(null);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || recordingPay) return;
    setError('');
    setRecordingPay(true);
    try {
      await apiFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: selected.customer.id,
          invoiceId: payInvoiceId || undefined,
          method: payMethod,
          amountPaise: rupeesToPaise(Number(payAmountRupees) || 0),
          referenceNo: payRef,
        }),
      });
      setPayRef('');
      toast.success('Repayment recorded!');
      await Promise.all([refresh(), openLedger(selected.customer.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setRecordingPay(false);
    }
  }

  function composeUdharReminder(c: CustomerSummaryDTO): string {
    return [
      `Namaste ${c.name} ji,`,
      `*${settings.shopName}* se polite payment reminder:`,
      `Aapka pending balance *${formatINR(c.totalDuePaise)}* hai${c.nextDueDate ? ` (Due: ${c.nextDueDate})` : ''}.`,
      settings.upiId ? `Aap UPI par pay karke screenshot share kar sakte hain: *${settings.upiId}*` : '',
      `Dhanyavaad!`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  async function sendUdharReminder(c: CustomerSummaryDTO) {
    const res = await shareToWhatsApp(c.phone, composeUdharReminder(c));
    if (res.ok) toast.success(`Opening WhatsApp reminder for ${c.name}...`);
    else if (res.copiedFallback) toast.info('Reminder message copied to clipboard!');
    else toast.error('Unable to open WhatsApp directly.');
  }

  const list = onlyDue ? customers.filter((c) => c.totalDuePaise > 0) : customers;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Udhar Khata &amp; Shop EMI</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track pending customer balances, partial repayments &amp; WhatsApp reminders.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-200">
          <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} className="h-4 w-4 rounded" />
          Show Only Pending Udhar
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          {loadingList && customers.length === 0 ? (
            <TableSkeleton rows={5} cols={3} />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3 text-right">Pending Udhar</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {list.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                        No customers with pending Udhar right now.
                      </td>
                    </tr>
                  ) : (
                    list.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900 dark:text-slate-100">{c.name}</div>
                          <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                            +91 {c.phone} {c.nextDueDate ? `• Due ${c.nextDueDate}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-bold text-amber-700 dark:text-amber-400">
                          {formatINR(c.totalDuePaise)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {c.totalDuePaise > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void sendUdharReminder(c)}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                  title="Send WhatsApp Udhar Reminder"
                                >
                                  <MessageCircle className="h-3 w-3" /> Remind
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await copyTextToClipboard(composeUdharReminder(c));
                                    if (ok) toast.success('Reminder copied!');
                                  }}
                                  className="rounded-md border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                  title="Copy reminder text"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={loadingLedgerId === c.id}
                              onClick={() => void openLedger(c.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            >
                              {loadingLedgerId === c.id && <Loader2 className="h-3 w-3 animate-spin" />}
                              Ledger
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Customer Khata Detail & Receive Payment */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827] lg:col-span-5">
          {!selected ? (
            <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
              Select a customer to view their Khata ledger, EMI schedule &amp; record payments.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-bold text-slate-950 dark:text-white">{selected.customer.name}</h3>
                  <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">+91 {selected.customer.phone}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Total Balance</div>
                  <div className="font-mono-num text-lg font-black text-amber-700 dark:text-amber-400">
                    {formatINR(selected.totalDuePaise)}
                  </div>
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
                  {error}
                </div>
              )}

              {selected.totalDuePaise > 0 && (
                <form
                  onSubmit={handleRecordPayment}
                  className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70"
                >
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200">Receive Udhar Repayment</div>
                  <select
                    value={payInvoiceId}
                    onChange={(e) => setPayInvoiceId(e.target.value)}
                    className={`${INPUT_XS} w-full`}
                  >
                    {selected.invoices
                      .filter((i) => i.balanceDuePaise > 0)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.invoiceNo} — Due {formatINR(i.balanceDuePaise)}
                        </option>
                      ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as 'CASH' | 'UPI' | 'CARD')}
                      className={INPUT_XS}
                    >
                      <option value="UPI">UPI</option>
                      <option value="CASH">Cash</option>
                      <option value="CARD">Card</option>
                    </select>
                    <input
                      type="number"
                      required
                      min={1}
                      step="0.01"
                      value={payAmountRupees}
                      onChange={(e) => setPayAmountRupees(e.target.value)}
                      placeholder="Amount ₹"
                      className={`${INPUT_XS} font-mono-num`}
                    />
                  </div>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="UPI UTR / Note (Optional)"
                    className={`${INPUT_XS} w-full`}
                  />
                  <ActionButton
                    type="submit"
                    loading={recordingPay}
                    loadingText="Recording..."
                    icon={<IndianRupee className="h-3.5 w-3.5" />}
                    className="w-full py-2 text-xs"
                  >
                    Record Payment
                  </ActionButton>
                </form>
              )}

              {selected.emiPlans.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Shop EMI Schedule
                  </div>
                  {selected.emiPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800"
                    >
                      {plan.installments.map((inst) => (
                        <div key={inst.id} className="flex items-center justify-between px-3 py-2">
                          <span>
                            EMI #{inst.installmentNo} •{' '}
                            <span className="font-mono-num text-slate-500 dark:text-slate-400">{inst.dueDate}</span>
                          </span>
                          <span className="font-mono-num font-bold">
                            {formatINR(inst.amountDuePaise)}{' '}
                            <span className="ml-1 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                              ({inst.status})
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Payment History
                </div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs dark:divide-slate-800 dark:border-slate-800">
                  {selected.payments.slice(0, 6).map((p) => (
                    <div key={p.id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-200">{p.method}</span>
                        <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">{p.paidAt.slice(0, 10)}</span>
                      </div>
                      <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                        + {formatINR(p.amountPaise)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const REPAIR_STAGES: RepairJobDTO['status'][] = ['RECEIVED', 'DIAGNOSING', 'WAITING_PARTS', 'READY', 'DELIVERED'];

export const RepairsPage: React.FC<{ settings: ShopSettingsDTO }> = ({ settings }) => {
  const toast = useToast();
  const [jobs, setJobs] = useState<RepairJobDTO[]>(() => getMemoryCache<RepairJobDTO[]>('repairs_list') ?? []);
  const [loadingList, setLoadingList] = useState(() => !getMemoryCache<RepairJobDTO[]>('repairs_list'));
  const [showNew, setShowNew] = useState(false);
  const [creating, setCreating] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deviceBrand, setDeviceBrand] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [faultDescription, setFaultDescription] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [advancePaid, setAdvancePaid] = useState('0');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await apiFetch<{ repairs: RepairJobDTO[] }>('/api/repairs');
      setJobs(res.repairs);
      writeSwrCache('repairs_list', res.repairs);
    } catch {
      const cached = await readSwrCache<RepairJobDTO[]>('repairs_list');
      if (cached) setJobs(cached);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleCreateJob(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    setError('');
    setCreating(true);
    try {
      await apiFetch('/api/repairs', {
        method: 'POST',
        body: JSON.stringify({
          customerName,
          customerPhone,
          deviceBrand,
          deviceModel,
          faultDescription,
          estimatedCostPaise: rupeesToPaise(Number(estimatedCost) || 0),
          advancePaidPaise: rupeesToPaise(Number(advancePaid) || 0),
        }),
      });
      setShowNew(false);
      setCustomerName('');
      setCustomerPhone('');
      setDeviceBrand('');
      setDeviceModel('');
      setFaultDescription('');
      setEstimatedCost('');
      setAdvancePaid('0');
      toast.success('Repair job card created!');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create repair job');
    } finally {
      setCreating(false);
    }
  }

  async function updateStatus(id: string, status: RepairJobDTO['status']) {
    setUpdatingId(id);
    const prev = jobs;
    setJobs((list) => list.map((j) => (j.id === id ? { ...j, status } : j)));
    try {
      await apiFetch(`/api/repairs/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast.success(`Repair status updated to ${status.replace('_', ' ')}.`);
    } catch {
      setJobs(prev);
      toast.error('Failed to update repair status.');
    } finally {
      setUpdatingId(null);
    }
  }

  async function notifyReady(job: RepairJobDTO) {
    const balance = Math.max(0, job.estimatedCostPaise - job.advancePaidPaise);
    const msg = `Namaste ${job.customerName} ji,\n*${settings.shopName}* se update: Aapka *${job.deviceBrand} ${job.deviceModel}* (${job.jobNo}) repair hokar ready hai! Balance: *${formatINR(balance)}*. Kripya shop se collect kar lein.`;
    const res = await shareToWhatsApp(job.customerPhone, msg);
    if (res.ok) toast.success('Opening WhatsApp ready alert...');
    else if (res.copiedFallback) toast.info('Ready message copied to clipboard!');
    else toast.error('Unable to open WhatsApp directly.');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Mobile Repairing Job Cards</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track customer service intake, status updates &amp; ready-for-pickup WhatsApp alerts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew(true)}
          className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm"
        >
          <Plus className="h-4 w-4" /> New Repair Job Card
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
          {error}
        </div>
      )}

      {loadingList && jobs.length === 0 ? (
        <TableSkeleton rows={4} cols={3} />
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {jobs.length === 0 ? (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-400 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-500">
              <Wrench className="mx-auto mb-2 h-6 w-6 opacity-40" />
              No repair job cards yet. Click &quot;New Repair Job Card&quot; to log a customer service request.
            </div>
          ) : (
            jobs.map((job) => (
              <div
                key={job.id}
                className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono-num text-xs font-bold text-slate-500 dark:text-slate-400">{job.jobNo}</span>
                    <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                      {job.deviceBrand} {job.deviceModel}
                    </h3>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      {job.customerName} • <span className="font-mono-num">{job.customerPhone}</span>
                    </div>
                  </div>
                  <select
                    disabled={updatingId === job.id}
                    value={job.status}
                    onChange={(e) => void updateStatus(job.id, e.target.value as RepairJobDTO['status'])}
                    className="rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {REPAIR_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st.replace('_', ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:bg-slate-900/70 dark:text-slate-300">
                  {job.faultDescription}
                </p>
                <div className="mt-3 flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Est:{' '}
                    <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                      {formatINR(job.estimatedCostPaise)}
                    </strong>
                    {job.advancePaidPaise > 0 ? ` • Adv: ${formatINR(job.advancePaidPaise)}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void notifyReady(job)}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3 w-3" /> WhatsApp Ready Alert
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={handleCreateJob}
            className="animate-pos-slide-up w-full max-w-md space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#111827]"
          >
            <h3 className="text-base font-bold text-slate-950 dark:text-white">New Mobile Repair Job Card</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer Name *"
                className={INPUT_SM}
              />
              <input
                required
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Mobile (10 digits) *"
                className={`${INPUT_SM} font-mono-num`}
              />
              <input
                required
                value={deviceBrand}
                onChange={(e) => setDeviceBrand(e.target.value)}
                placeholder="Brand *"
                className={INPUT_SM}
              />
              <input
                required
                value={deviceModel}
                onChange={(e) => setDeviceModel(e.target.value)}
                placeholder="Model *"
                className={INPUT_SM}
              />
            </div>
            <textarea
              required
              rows={2}
              value={faultDescription}
              onChange={(e) => setFaultDescription(e.target.value)}
              placeholder="Fault description (e.g., Broken display, charging port loose) *"
              className={`${INPUT_SM} w-full`}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                min={0}
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                placeholder="Estimated Cost (₹)"
                className={`${INPUT_SM} font-mono-num`}
              />
              <input
                type="number"
                min={0}
                value={advancePaid}
                onChange={(e) => setAdvancePaid(e.target.value)}
                placeholder="Advance Paid (₹)"
                className={`${INPUT_SM} font-mono-num`}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <ActionButton type="submit" loading={creating} loadingText="Creating..." className="px-4 py-2 text-xs">
                Create Job Card
              </ActionButton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
