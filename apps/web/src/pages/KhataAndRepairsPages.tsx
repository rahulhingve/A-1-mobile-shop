import React, { useEffect, useState } from 'react';
import { buildWhatsAppUrl, formatINR, rupeesToPaise } from '@pos/shared';
import { IndianRupee, MessageCircle, Plus, Wrench } from 'lucide-react';
import { apiFetch, type CustomerSummaryDTO, type RepairJobDTO, type ShopSettingsDTO } from '../lib/api';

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

export const KhataPage: React.FC<{ settings: ShopSettingsDTO }> = ({ settings }) => {
  const [customers, setCustomers] = useState<CustomerSummaryDTO[]>([]);
  const [onlyDue, setOnlyDue] = useState(true);
  const [selected, setSelected] = useState<LedgerResponse | null>(null);
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'UPI' | 'CARD'>('UPI');
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payRef, setPayRef] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    const res = await apiFetch<{ customers: CustomerSummaryDTO[] }>('/api/customers');
    setCustomers(res.customers);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function openLedger(id: string) {
    setError('');
    const res = await apiFetch<LedgerResponse>(`/api/customers/${id}/ledger`);
    setSelected(res);
    const firstDue = res.invoices.find((i) => i.balanceDuePaise > 0);
    setPayInvoiceId(firstDue?.id ?? '');
    setPayAmountRupees(firstDue ? String((firstDue.balanceDuePaise / 100).toFixed(2)) : '');
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setError('');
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
      await refresh();
      await openLedger(selected.customer.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment');
    }
  }

  function sendUdharReminder(c: CustomerSummaryDTO) {
    const msg = [
      `Namaste ${c.name} ji,`,
      `*${settings.shopName}* se polite payment reminder:`,
      `Aapka pending balance *${formatINR(c.totalDuePaise)}* hai${c.nextDueDate ? ` (Due: ${c.nextDueDate})` : ''}.`,
      settings.upiId ? `Aap UPI par pay karke screenshot share kar sakte hain: *${settings.upiId}*` : '',
      `Dhanyavaad!`,
    ]
      .filter(Boolean)
      .join('\n');
    window.open(buildWhatsAppUrl(c.phone, msg), '_blank', 'noopener,noreferrer');
  }

  const list = onlyDue ? customers.filter((c) => c.totalDuePaise > 0) : customers;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Udhar Khata &amp; Shop EMI</h2>
          <p className="text-xs text-slate-500">Track pending customer balances, partial repayments &amp; WhatsApp reminders.</p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
          <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} className="h-4 w-4 rounded" />
          Show Only Pending Udhar
        </label>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white lg:col-span-7">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3 text-right">Pending Udhar</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-10 text-center text-slate-400">
                    No customers with pending Udhar right now.
                  </td>
                </tr>
              ) : (
                list.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{c.name}</div>
                      <div className="font-mono-num text-[11px] text-slate-500">
                        +91 {c.phone} {c.nextDueDate ? `• Due ${c.nextDueDate}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-amber-700">
                      {formatINR(c.totalDuePaise)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        {c.totalDuePaise > 0 && (
                          <button
                            onClick={() => sendUdharReminder(c)}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            title="Send WhatsApp Udhar Reminder"
                          >
                            <MessageCircle className="h-3 w-3" /> Remind
                          </button>
                        )}
                        <button
                          onClick={() => openLedger(c.id)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Open Ledger
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Customer Khata Detail & Receive Payment */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          {!selected ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Select a customer to view their Khata ledger, EMI schedule &amp; record payments.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-950">{selected.customer.name}</h3>
                  <div className="font-mono-num text-xs text-slate-500">+91 {selected.customer.phone}</div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Total Balance</div>
                  <div className="font-mono-num text-lg font-black text-amber-700">
                    {formatINR(selected.totalDuePaise)}
                  </div>
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
              )}

              {selected.totalDuePaise > 0 && (
                <form onSubmit={handleRecordPayment} className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs font-bold text-slate-800">Receive Udhar Repayment</div>
                  <select
                    value={payInvoiceId}
                    onChange={(e) => setPayInvoiceId(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num text-xs"
                    />
                  </div>
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="UPI UTR / Note (Optional)"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button type="submit" className="btn-brand flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold">
                    <IndianRupee className="h-3.5 w-3.5" /> Record Payment
                  </button>
                </form>
              )}

              {/* EMI Installments (MDM-Ready!) */}
              {selected.emiPlans.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Shop EMI Schedule</div>
                  {selected.emiPlans.map((plan) => (
                    <div key={plan.id} className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                      {plan.installments.map((inst) => (
                        <div key={inst.id} className="flex items-center justify-between px-3 py-2">
                          <span>
                            EMI #{inst.installmentNo} • <span className="font-mono-num text-slate-500">{inst.dueDate}</span>
                          </span>
                          <span className="font-mono-num font-bold">
                            {formatINR(inst.amountDuePaise)}{' '}
                            <span className="ml-1 text-[10px] uppercase text-slate-500">({inst.status})</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {/* Recent Payments */}
              <div>
                <div className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">Payment History</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                  {selected.payments.slice(0, 6).map((p) => (
                    <div key={p.id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-semibold text-slate-800">{p.method}</span>
                        <span className="ml-2 text-[11px] text-slate-500">{p.paidAt.slice(0, 10)}</span>
                      </div>
                      <span className="font-mono-num font-bold text-emerald-700">+ {formatINR(p.amountPaise)}</span>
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
  const [jobs, setJobs] = useState<RepairJobDTO[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deviceBrand, setDeviceBrand] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [faultDescription, setFaultDescription] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [advancePaid, setAdvancePaid] = useState('0');
  const [error, setError] = useState('');

  async function refresh() {
    const res = await apiFetch<{ repairs: RepairJobDTO[] }>('/api/repairs');
    setJobs(res.repairs);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleCreateJob(e: React.FormEvent) {
    e.preventDefault();
    setError('');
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
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create repair job');
    }
  }

  async function updateStatus(id: string, status: RepairJobDTO['status']) {
    await apiFetch(`/api/repairs/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    await refresh();
  }

  function notifyReady(job: RepairJobDTO) {
    const balance = Math.max(0, job.estimatedCostPaise - job.advancePaidPaise);
    const msg = `Namaste ${job.customerName} ji,\n*${settings.shopName}* se update: Aapka *${job.deviceBrand} ${job.deviceModel}* (${job.jobNo}) repair hokar ready hai! Balance: *${formatINR(balance)}*. Kripya shop se collect kar lein.`;
    window.open(buildWhatsAppUrl(job.customerPhone, msg), '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Mobile Repairing Job Cards</h2>
          <p className="text-xs text-slate-500">Track customer service intake, status updates &amp; ready-for-pickup WhatsApp alerts.</p>
        </div>
        <button onClick={() => setShowNew(true)} className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold">
          <Plus className="h-4 w-4" /> New Repair Job Card
        </button>
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">{error}</div>}

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {jobs.length === 0 ? (
          <div className="col-span-full rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-400">
            <Wrench className="mx-auto mb-2 h-6 w-6 opacity-40" />
            No repair job cards yet. Click &quot;New Repair Job Card&quot; to log a customer service request.
          </div>
        ) : (
          jobs.map((job) => (
            <div key={job.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono-num text-xs font-bold text-slate-500">{job.jobNo}</span>
                  <h3 className="text-sm font-bold text-slate-950">
                    {job.deviceBrand} {job.deviceModel}
                  </h3>
                  <div className="text-xs text-slate-600">
                    {job.customerName} • <span className="font-mono-num">{job.customerPhone}</span>
                  </div>
                </div>
                <select
                  value={job.status}
                  onChange={(e) => updateStatus(job.id, e.target.value as RepairJobDTO['status'])}
                  className="rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-800"
                >
                  {REPAIR_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">{job.faultDescription}</p>
              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="text-slate-600">
                  Est: <strong className="font-mono-num text-slate-900">{formatINR(job.estimatedCostPaise)}</strong>
                  {job.advancePaidPaise > 0 ? ` • Adv: ${formatINR(job.advancePaidPaise)}` : ''}
                </span>
                <button
                  onClick={() => notifyReady(job)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  <MessageCircle className="h-3 w-3" /> WhatsApp Ready Alert
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <form onSubmit={handleCreateJob} className="w-full max-w-md space-y-3 rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-950">New Mobile Repair Job Card</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer Name *" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input required type="tel" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Mobile (10 digits) *" className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
              <input required value={deviceBrand} onChange={(e) => setDeviceBrand(e.target.value)} placeholder="Brand *" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
              <input required value={deviceModel} onChange={(e) => setDeviceModel(e.target.value)} placeholder="Model *" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <textarea
              required
              rows={2}
              value={faultDescription}
              onChange={(e) => setFaultDescription(e.target.value)}
              placeholder="Fault description (e.g., Broken display, charging port loose) *"
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input type="number" min={0} value={estimatedCost} onChange={(e) => setEstimatedCost(e.target.value)} placeholder="Estimated Cost (₹)" className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
              <input type="number" min={0} value={advancePaid} onChange={(e) => setAdvancePaid(e.target.value)} placeholder="Advance Paid (₹)" className="rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNew(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">Cancel</button>
              <button type="submit" className="btn-brand rounded-lg px-4 py-2 text-xs font-semibold">Create Job Card</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
