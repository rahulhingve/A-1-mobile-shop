import React, { useEffect, useState } from 'react';
import { formatINR, rupeesToPaise, type BillTheme, type PaperSize, type QrMode, type SignMode } from '@pos/shared';
import { Download, Palette, Save, Shield, Upload, UserPlus } from 'lucide-react';
import { apiFetch, compressImageToBase64, resolveMediaUrl, type ShopSettingsDTO } from '../lib/api';

const BRAND_SWATCHES = [
  { name: 'Cobalt Blue', hex: '#1D4ED8' },
  { name: 'Royal Gold', hex: '#B45309' },
  { name: 'Emerald', hex: '#047857' },
  { name: 'Crimson', hex: '#BE123C' },
  { name: 'Slate Obsidian', hex: '#0F172A' },
  { name: 'Deep Indigo', hex: '#4338CA' },
];

export const SettingsPage: React.FC<{
  settings: ShopSettingsDTO;
  onUpdated: (next: ShopSettingsDTO) => void;
}> = ({ settings, onUpdated }) => {
  const [form, setForm] = useState(settings);
  const [staff, setStaff] = useState<Array<{ id: string; name: string; phone: string; role: string; maxDiscountPaise: number; isActive: number }>>([]);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffPass, setNewStaffPass] = useState('');
  const [newStaffCap, setNewStaffCap] = useState('300');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ staff: typeof staff }>('/api/staff')
      .then((res) => setStaff(res.staff))
      .catch(() => {});
  }, []);

  async function handleUploadAsset(e: React.ChangeEvent<HTMLInputElement>, field: 'logoMediaKey' | 'signatureMediaKey') {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const dataBase64 = await compressImageToBase64(file, 900, 0.9);
      const scope = field === 'signatureMediaKey' ? 'owner' : 'shop';
      const uploaded = await apiFetch<{ key: string; signedUrl: string | null }>('/api/media/upload', {
        method: 'POST',
        body: JSON.stringify({ scope, dataBase64 }),
      });
      const updated = await apiFetch<{ settings: ShopSettingsDTO }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: uploaded.key }),
      });
      setForm(updated.settings);
      onUpdated(updated.settings);
      setMsg(field === 'logoMediaKey' ? 'Shop logo updated.' : 'Digital signature updated securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asset upload failed');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      const res = await apiFetch<{ settings: ShopSettingsDTO }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          shopName: form.shopName,
          tagline: form.tagline,
          proprietorName: form.proprietorName,
          address: form.address,
          phone: form.phone,
          gstin: form.gstin,
          stateCode: form.stateCode,
          upiId: form.upiId,
          invoicePrefix: form.invoicePrefix,
          nextInvoiceSeq: Number(form.nextInvoiceSeq),
          defaultGstEnabled: form.defaultGstEnabled,
          defaultGstMode: form.defaultGstMode,
          defaultTheme: form.defaultTheme,
          defaultPaperSize: form.defaultPaperSize,
          defaultSignMode: form.defaultSignMode,
          defaultQrMode: form.defaultQrMode,
          primaryColor: form.primaryColor,
          declarationText: form.declarationText,
        }),
      });
      setForm(res.settings);
      onUpdated(res.settings);
      setMsg('Shop settings, primary color & default bill preferences saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    }
  }

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: newStaffName,
          phone: newStaffPhone,
          password: newStaffPass,
          maxDiscountPaise: rupeesToPaise(Number(newStaffCap) || 0),
        }),
      });
      setNewStaffName('');
      setNewStaffPhone('');
      setNewStaffPass('');
      const res = await apiFetch<{ staff: typeof staff }>('/api/staff');
      setStaff(res.staff);
      setMsg('Staff account created with restricted permissions.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create staff');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-950">Shop Settings, Branding &amp; Staff RBAC</h2>
        <p className="text-xs text-slate-500">
          All shop details, logo, signature, primary brand color, and all 4 bill templates are configured live here.
        </p>
      </div>

      {msg && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800">{msg}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700">{error}</div>}

      <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Shop Profile + Logo & Sign Upload */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <h3 className="text-sm font-bold text-slate-900">Shop Profile &amp; Tax Details</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Shop Name</label>
              <input value={form.shopName} onChange={(e) => setForm({ ...form, shopName: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Proprietor Name</label>
              <input value={form.proprietorName} onChange={(e) => setForm({ ...form, proprietorName: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Tagline</label>
              <input value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Shop Mobile</label>
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Full Address</label>
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">GSTIN</label>
              <input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Shop UPI ID (QR)</label>
              <input value={form.upiId} onChange={(e) => setForm({ ...form, upiId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Next Bill Seq #</label>
              <input type="number" min={1} value={form.nextInvoiceSeq} onChange={(e) => setForm({ ...form, nextInvoiceSeq: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm" />
            </div>
          </div>

          {/* Logo & Digital Signature Uploaders */}
          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 text-xs font-bold text-slate-700">Shop Logo Image</div>
              {resolveMediaUrl(form.logoUrl) && (
                <img src={resolveMediaUrl(form.logoUrl)!} alt="Logo" className="mb-2 h-14 rounded border border-slate-200 bg-slate-900 p-1 object-contain" />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                <Upload className="h-3.5 w-3.5" /> Upload Logo (PNG/JPG)
                <input type="file" accept="image/*" onChange={(e) => handleUploadAsset(e, 'logoMediaKey')} className="hidden" />
              </label>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 text-xs font-bold text-slate-700">Authorized Signature Image</div>
              {resolveMediaUrl(form.signatureUrl) && (
                <img src={resolveMediaUrl(form.signatureUrl)!} alt="Signature" className="mb-2 h-14 rounded border border-slate-200 bg-white p-1 object-contain" />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                <Upload className="h-3.5 w-3.5" /> Upload Sign (Transparent PNG)
                <input type="file" accept="image/*" onChange={(e) => handleUploadAsset(e, 'signatureMediaKey')} className="hidden" />
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Invoice Declaration &amp; Warranty Terms</label>
            <textarea rows={2} value={form.declarationText} onChange={(e) => setForm({ ...form, declarationText: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs" />
          </div>
        </div>

        {/* Right: Primary Color Picker & All 4 Bill Template Defaults */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">Primary Brand Color &amp; Bill Defaults</h3>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600">Primary Accent Color (App + Bills)</label>
            <div className="flex flex-wrap items-center gap-2">
              {BRAND_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  title={s.name}
                  onClick={() => setForm({ ...form, primaryColor: s.hex })}
                  className={`h-8 w-8 rounded-full border-2 transition ${
                    form.primaryColor.toLowerCase() === s.hex.toLowerCase() ? 'scale-110 border-slate-950' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: s.hex }}
                />
              ))}
              <input
                type="color"
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
              />
              <span className="font-mono-num text-xs font-bold text-slate-600">{form.primaryColor}</span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Default Bill Design Template</label>
            <select
              value={form.defaultTheme}
              onChange={(e) => setForm({ ...form, defaultTheme: e.target.value as BillTheme })}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              <option value="modern-blue">1. Modern Tech (Dynamic Brand Color — A4)</option>
              <option value="royal-gold">2. Royal Black &amp; Gold (Luxury Heritage — A4)</option>
              <option value="bw-inksaver">3. Clean B&amp;W Laser Ink-Saver (A4)</option>
              <option value="compact-a5">4. Compact Half-Page Bill (A5 — 2 per A4)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Default Paper Size</label>
              <select value={form.defaultPaperSize} onChange={(e) => setForm({ ...form, defaultPaperSize: e.target.value as PaperSize })} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs">
                <option value="A4">A4 Full Page</option>
                <option value="A5">A5 Half Page</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Default Signature Mode</label>
              <select value={form.defaultSignMode} onChange={(e) => setForm({ ...form, defaultSignMode: e.target.value as SignMode })} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs">
                <option value="DIGITAL">Auto Digital Sign + Stamp</option>
                <option value="MANUAL">Manual Blank Box</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Default UPI QR Code</label>
            <select value={form.defaultQrMode} onChange={(e) => setForm({ ...form, defaultQrMode: e.target.value as QrMode })} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs">
              <option value="DYNAMIC_BALANCE">Dynamic Balance Due QR</option>
              <option value="STATIC_SHOP">Static Shop UPI QR</option>
              <option value="HIDDEN">Hide QR by Default</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800">
            <span>Enable GST Tax Invoice by default</span>
            <input type="checkbox" checked={form.defaultGstEnabled} onChange={(e) => setForm({ ...form, defaultGstEnabled: e.target.checked })} className="h-4 w-4 rounded" />
          </label>

          <button type="submit" className="btn-brand flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold">
            <Save className="h-4 w-4" /> Save Settings &amp; Theme
          </button>
        </div>
      </form>

      {/* Staff RBAC Accounts Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-700" />
          <h3 className="text-sm font-bold text-slate-900">Staff Accounts &amp; Role-Based Access Control</h3>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleAddStaff} className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-4 lg:col-span-5">
            <div className="text-xs font-bold text-slate-800">Add New Counter Staff</div>
            <input required value={newStaffName} onChange={(e) => setNewStaffName(e.target.value)} placeholder="Staff Name *" className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-xs" />
            <input required type="tel" value={newStaffPhone} onChange={(e) => setNewStaffPhone(e.target.value)} placeholder="10-Digit Mobile *" className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-mono-num text-xs" />
            <input required type="password" minLength={8} value={newStaffPass} onChange={(e) => setNewStaffPass(e.target.value)} placeholder="Password (min 8 chars) *" className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-xs" />
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-slate-600">Max Staff Discount Limit (₹)</label>
              <input type="number" min={0} value={newStaffCap} onChange={(e) => setNewStaffCap(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-mono-num text-xs" />
            </div>
            <button type="submit" className="btn-brand flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold">
              <UserPlus className="h-3.5 w-3.5" /> Create Restricted Staff Login
            </button>
          </form>

          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 lg:col-span-7">
            {staff.map((u) => (
              <div key={u.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    {u.name}{' '}
                    <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                      {u.role}
                    </span>
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-500">
                    +91 {u.phone} {u.role === 'STAFF' ? `• Max Discount: ${formatINR(u.maxDiscountPaise)}` : ''}
                  </div>
                </div>
                {u.role === 'STAFF' && (
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/staff/${u.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ isActive: !u.isActive }),
                      });
                      const res = await apiFetch<{ staff: typeof staff }>('/api/staff');
                      setStaff(res.staff);
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                      u.isActive ? 'border border-rose-200 bg-rose-50 text-rose-700' : 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {u.isActive ? 'Disable' : 'Re-Enable'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export const ReportsPage: React.FC = () => {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [records, setRecords] = useState<
    Array<{ invoiceNo: string; date: string; customerName: string; customerGstin: string; placeOfSupply: string; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; grandTotalPaise: number }>
  >([]);
  const [logs, setLogs] = useState<Array<{ id: string; action: string; entityType: string; entityId: string; createdAt: string }>>([]);

  useEffect(() => {
    apiFetch<{ records: typeof records }>(`/api/reports/gstr1?month=${month}`)
      .then((res) => setRecords(res.records))
      .catch(() => {});
    apiFetch<{ logs: typeof logs }>('/api/audit-logs')
      .then((res) => setLogs(res.logs))
      .catch(() => {});
  }, [month]);

  function exportCsv() {
    const header = 'InvoiceNo,Date,CustomerName,BuyerGSTIN,PlaceOfSupply,Taxable,CGST,SGST,IGST,GrandTotal\n';
    const body = records
      .map(
        (r) =>
          `"${r.invoiceNo}","${r.date}","${r.customerName.replace(/"/g, '""')}","${r.customerGstin}","${r.placeOfSupply}",${(r.taxablePaise / 100).toFixed(2)},${(r.cgstPaise / 100).toFixed(2)},${(r.sgstPaise / 100).toFixed(2)},${(r.igstPaise / 100).toFixed(2)},${(r.grandTotalPaise / 100).toFixed(2)}`,
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR1-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">GSTR-1 CA Report &amp; Security Audit Log</h2>
          <p className="text-xs text-slate-500">Owner-only monthly GST sales export and immutable action audit trail.</p>
        </div>
        <div className="flex items-center gap-2">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold" />
          <button onClick={exportCsv} disabled={records.length === 0} className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold">
            <Download className="h-3.5 w-3.5" /> Export GSTR-1 CSV
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
              <th className="px-4 py-3">Invoice</th>
              <th className="px-4 py-3">Customer / GSTIN</th>
              <th className="px-4 py-3 text-right">Taxable</th>
              <th className="px-4 py-3 text-right">CGST</th>
              <th className="px-4 py-3 text-right">SGST</th>
              <th className="px-4 py-3 text-right">IGST</th>
              <th className="px-4 py-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono-num">
            {records.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center font-sans text-slate-400">
                  No GST-enabled Tax Invoices recorded for {month}.
                </td>
              </tr>
            ) : (
              records.map((r) => (
                <tr key={r.invoiceNo}>
                  <td className="px-4 py-2.5 font-bold">{r.invoiceNo}</td>
                  <td className="px-4 py-2.5 font-sans">
                    {r.customerName} <span className="font-mono-num text-[10px] text-slate-500">({r.customerGstin})</span>
                  </td>
                  <td className="px-4 py-2.5 text-right">{formatINR(r.taxablePaise, false)}</td>
                  <td className="px-4 py-2.5 text-right">{formatINR(r.cgstPaise, false)}</td>
                  <td className="px-4 py-2.5 text-right">{formatINR(r.sgstPaise, false)}</td>
                  <td className="px-4 py-2.5 text-right">{formatINR(r.igstPaise, false)}</td>
                  <td className="px-4 py-2.5 text-right font-bold">{formatINR(r.grandTotalPaise)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">Recent Immutable Security Audit Logs</h3>
        <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
          {logs.map((l) => (
            <div key={l.id} className="flex items-center justify-between py-2">
              <div>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-num text-[10.5px] font-bold text-slate-800">{l.action}</span>
                <span className="ml-2 text-slate-600">
                  {l.entityType} ({l.entityId.slice(0, 8)})
                </span>
              </div>
              <span className="font-mono-num text-[11px] text-slate-400">{l.createdAt.replace('T', ' ').slice(0, 19)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
