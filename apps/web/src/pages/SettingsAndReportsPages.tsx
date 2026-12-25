import React, { useEffect, useState } from 'react';
import { formatINR, rupeesToPaise, type BillTheme, type PaperSize, type QrMode, type SignMode } from '@pos/shared';
import { Download, Monitor, Moon, Palette, Save, Shield, Sun, Upload, UserPlus } from 'lucide-react';
import { apiFetch, compressImageToBase64, resolveMediaUrl, type ShopSettingsDTO } from '../lib/api';
import { useTheme, type ThemeMode } from '../lib/theme';
import { ActionButton, TableSkeleton, useToast } from '../components/UiPrimitives';
import { UpdateSettingsCard } from '../components/UpdateCenter';

const BRAND_SWATCHES = [
  { name: 'Cobalt Blue', hex: '#1D4ED8' },
  { name: 'Royal Gold', hex: '#B45309' },
  { name: 'Emerald', hex: '#047857' },
  { name: 'Crimson', hex: '#BE123C' },
  { name: 'Slate Obsidian', hex: '#0F172A' },
  { name: 'Deep Indigo', hex: '#4338CA' },
];

const INPUT_CLASS =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
const SELECT_XS =
  'w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

export const SettingsPage: React.FC<{
  settings: ShopSettingsDTO;
  onUpdated: (next: ShopSettingsDTO) => void;
}> = ({ settings, onUpdated }) => {
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const toast = useToast();

  const [form, setForm] = useState(settings);
  const [staff, setStaff] = useState<Array<{ id: string; name: string; phone: string; role: string; maxDiscountPaise: number; isActive: number }>>([]);
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffPass, setNewStaffPass] = useState('');
  const [newStaffCap, setNewStaffCap] = useState('300');
  const [savingSettings, setSavingSettings] = useState(false);
  const [addingStaff, setAddingStaff] = useState(false);
  const [uploadingField, setUploadingField] = useState<'logoMediaKey' | 'signatureMediaKey' | null>(null);
  const [togglingStaffId, setTogglingStaffId] = useState<string | null>(null);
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
    setUploadingField(field);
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
      toast.success(field === 'logoMediaKey' ? 'Shop logo updated!' : 'Digital signature updated securely!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asset upload failed');
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (savingSettings) return;
    setError('');
    setSavingSettings(true);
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
      toast.success('Shop settings, primary color & bill defaults saved!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    if (addingStaff) return;
    setError('');
    setAddingStaff(true);
    try {
      const created = await apiFetch<{ staff: (typeof staff)[number] }>('/api/staff', {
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
      setStaff((prev) => [created.staff, ...prev]);
      toast.success('Staff account created with restricted permissions.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create staff');
    } finally {
      setAddingStaff(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">
          Shop Settings, Branding &amp; Staff RBAC
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          All shop details, logo, signature, primary brand color, Day/Night theme, and all 4 bill templates are configured live here.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
          {error}
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Shop Profile + Logo & Sign Upload */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827] lg:col-span-7">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Shop Profile &amp; Tax Details</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Shop Name</label>
              <input value={form.shopName} onChange={(e) => setForm({ ...form, shopName: e.target.value })} className={INPUT_CLASS} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Proprietor Name</label>
              <input value={form.proprietorName} onChange={(e) => setForm({ ...form, proprietorName: e.target.value })} className={INPUT_CLASS} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Tagline</label>
              <input value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} className={INPUT_CLASS} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Shop Mobile</label>
              <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={`${INPUT_CLASS} font-mono-num`} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Full Address</label>
            <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={INPUT_CLASS} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">GSTIN</label>
              <input
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                className={`${INPUT_CLASS} font-mono-num`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Shop UPI ID (QR)</label>
              <input value={form.upiId} onChange={(e) => setForm({ ...form, upiId: e.target.value })} className={`${INPUT_CLASS} font-mono-num`} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Next Bill Seq #</label>
              <input
                type="number"
                min={1}
                value={form.nextInvoiceSeq}
                onChange={(e) => setForm({ ...form, nextInvoiceSeq: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-mono-num`}
              />
            </div>
          </div>

          {/* Logo & Digital Signature Uploaders */}
          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 dark:border-slate-800 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-300">Shop Logo Image</div>
              {resolveMediaUrl(form.logoUrl) && (
                <img src={resolveMediaUrl(form.logoUrl)!} alt="Logo" className="mb-2 h-14 rounded border border-slate-200 bg-slate-900 p-1 object-contain" />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Upload className="h-3.5 w-3.5" />
                {uploadingField === 'logoMediaKey' ? 'Uploading...' : 'Upload Logo (PNG/JPG)'}
                <input type="file" accept="image/*" onChange={(e) => void handleUploadAsset(e, 'logoMediaKey')} className="hidden" />
              </label>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-300">Authorized Signature Image</div>
              {resolveMediaUrl(form.signatureUrl) && (
                <img src={resolveMediaUrl(form.signatureUrl)!} alt="Signature" className="mb-2 h-14 rounded border border-slate-200 bg-white p-1 object-contain" />
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <Upload className="h-3.5 w-3.5" />
                {uploadingField === 'signatureMediaKey' ? 'Uploading...' : 'Upload Sign (PNG)'}
                <input type="file" accept="image/*" onChange={(e) => void handleUploadAsset(e, 'signatureMediaKey')} className="hidden" />
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
              Invoice Declaration &amp; Warranty Terms
            </label>
            <textarea
              rows={2}
              value={form.declarationText}
              onChange={(e) => setForm({ ...form, declarationText: e.target.value })}
              className={`${INPUT_CLASS} text-xs`}
            />
          </div>
        </div>

        {/* Right: Appearance + Primary Color Picker & All 4 Bill Template Defaults */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827] lg:col-span-5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-slate-600 dark:text-slate-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Theme, Primary Color &amp; Bill Defaults</h3>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-400">
              App Appearance (Day / Night Mode)
            </label>
            <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900/70">
              {(
                [
                  { id: 'light', label: 'Light', icon: Sun },
                  { id: 'dark', label: 'Night', icon: Moon },
                  { id: 'system', label: 'System', icon: Monitor },
                ] as Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map((opt) => {
                const Icon = opt.icon;
                const active = themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setThemeMode(opt.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-slate-950 shadow-sm dark:bg-slate-800 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-400">
              Primary Accent Color (App + Bills)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {BRAND_SWATCHES.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  title={s.name}
                  onClick={() => setForm({ ...form, primaryColor: s.hex })}
                  className={`h-8 w-8 rounded-full border-2 transition ${
                    form.primaryColor.toLowerCase() === s.hex.toLowerCase()
                      ? 'scale-110 border-slate-950 dark:border-white'
                      : 'border-transparent'
                  }`}
                  style={{ backgroundColor: s.hex }}
                />
              ))}
              <input
                type="color"
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="h-8 w-10 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800"
              />
              <span className="font-mono-num text-xs font-bold text-slate-600 dark:text-slate-400">{form.primaryColor}</span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
              Default Bill Design Template
            </label>
            <select
              value={form.defaultTheme}
              onChange={(e) => setForm({ ...form, defaultTheme: e.target.value as BillTheme })}
              className={`${SELECT_XS} font-semibold`}
            >
              <option value="modern-blue">1. Modern Tech (Dynamic Brand Color — A4)</option>
              <option value="royal-gold">2. Royal Black &amp; Gold (Luxury Heritage — A4)</option>
              <option value="bw-inksaver">3. Clean B&amp;W Laser Ink-Saver (A4)</option>
              <option value="compact-a5">4. Compact Half-Page Bill (A5 — 2 per A4)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Default Paper Size</label>
              <select
                value={form.defaultPaperSize}
                onChange={(e) => setForm({ ...form, defaultPaperSize: e.target.value as PaperSize })}
                className={SELECT_XS}
              >
                <option value="A4">A4 Full Page</option>
                <option value="A5">A5 Half Page</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Default Signature Mode
              </label>
              <select
                value={form.defaultSignMode}
                onChange={(e) => setForm({ ...form, defaultSignMode: e.target.value as SignMode })}
                className={SELECT_XS}
              >
                <option value="DIGITAL">Auto Digital Sign + Stamp</option>
                <option value="MANUAL">Manual Blank Box</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-400">Default UPI QR Code</label>
            <select
              value={form.defaultQrMode}
              onChange={(e) => setForm({ ...form, defaultQrMode: e.target.value as QrMode })}
              className={SELECT_XS}
            >
              <option value="DYNAMIC_BALANCE">Dynamic Balance Due QR</option>
              <option value="STATIC_SHOP">Static Shop UPI QR</option>
              <option value="HIDDEN">Hide QR by Default</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200">
            <span>Enable GST Tax Invoice by default</span>
            <input
              type="checkbox"
              checked={form.defaultGstEnabled}
              onChange={(e) => setForm({ ...form, defaultGstEnabled: e.target.checked })}
              className="h-4 w-4 rounded"
            />
          </label>

          <ActionButton
            type="submit"
            loading={savingSettings}
            loadingText="Saving..."
            icon={<Save className="h-4 w-4" />}
            className="w-full py-2.5 text-sm"
          >
            Save Settings &amp; Theme
          </ActionButton>
        </div>
      </form>

      {/* App Updates & Channel Selector (Stable vs Development RC) */}
      <UpdateSettingsCard />

      {/* Staff RBAC Accounts Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-4 flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-700 dark:text-slate-300" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Staff Accounts &amp; Role-Based Access Control</h3>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleAddStaff}
            className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/70 lg:col-span-5"
          >
            <div className="text-xs font-bold text-slate-800 dark:text-slate-200">Add New Counter Staff</div>
            <input
              required
              value={newStaffName}
              onChange={(e) => setNewStaffName(e.target.value)}
              placeholder="Staff Name *"
              className={`${INPUT_CLASS} text-xs`}
            />
            <input
              required
              type="tel"
              value={newStaffPhone}
              onChange={(e) => setNewStaffPhone(e.target.value)}
              placeholder="10-Digit Mobile *"
              className={`${INPUT_CLASS} font-mono-num text-xs`}
            />
            <input
              required
              type="password"
              minLength={8}
              value={newStaffPass}
              onChange={(e) => setNewStaffPass(e.target.value)}
              placeholder="Password (min 8 chars) *"
              className={`${INPUT_CLASS} text-xs`}
            />
            <div>
              <label className="mb-0.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Max Staff Discount Limit (₹)
              </label>
              <input
                type="number"
                min={0}
                value={newStaffCap}
                onChange={(e) => setNewStaffCap(e.target.value)}
                className={`${INPUT_CLASS} font-mono-num text-xs`}
              />
            </div>
            <ActionButton
              type="submit"
              loading={addingStaff}
              loadingText="Creating..."
              icon={<UserPlus className="h-3.5 w-3.5" />}
              className="w-full py-2 text-xs"
            >
              Create Restricted Staff Login
            </ActionButton>
          </form>

          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800 lg:col-span-7">
            {staff.map((u) => (
              <div key={u.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    {u.name}{' '}
                    <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {u.role}
                    </span>
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    +91 {u.phone} {u.role === 'STAFF' ? `• Max Discount: ${formatINR(u.maxDiscountPaise)}` : ''}
                  </div>
                </div>
                {u.role === 'STAFF' && (
                  <ActionButton
                    variant={u.isActive ? 'danger' : 'secondary'}
                    loading={togglingStaffId === u.id}
                    onClick={async () => {
                      setTogglingStaffId(u.id);
                      try {
                        await apiFetch(`/api/staff/${u.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isActive: !u.isActive }),
                        });
                        setStaff((prev) => prev.map((s) => (s.id === u.id ? { ...s, isActive: u.isActive ? 0 : 1 } : s)));
                        toast.info(u.isActive ? 'Staff login disabled.' : 'Staff login re-enabled.');
                      } finally {
                        setTogglingStaffId(null);
                      }
                    }}
                    className="px-2.5 py-1 text-[11px]"
                  >
                    {u.isActive ? 'Disable' : 'Re-Enable'}
                  </ActionButton>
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
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<
    Array<{ invoiceNo: string; date: string; customerName: string; customerGstin: string; placeOfSupply: string; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; grandTotalPaise: number }>
  >([]);
  const [logs, setLogs] = useState<Array<{ id: string; action: string; entityType: string; entityId: string; createdAt: string }>>([]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch<{ records: typeof records }>(`/api/reports/gstr1?month=${month}`)
        .then((res) => setRecords(res.records))
        .catch(() => {}),
      apiFetch<{ logs: typeof logs }>('/api/audit-logs')
        .then((res) => setLogs(res.logs))
        .catch(() => {}),
    ]).finally(() => setLoading(false));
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
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">
            GSTR-1 CA Report &amp; Security Audit Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Owner-only monthly GST sales export and immutable action audit trail.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-100"
          />
          <button
            type="button"
            onClick={exportCsv}
            disabled={records.length === 0}
            className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" /> Export GSTR-1 CSV
          </button>
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Customer / GSTIN</th>
                <th className="px-4 py-3 text-right">Taxable</th>
                <th className="px-4 py-3 text-right">CGST</th>
                <th className="px-4 py-3 text-right">SGST</th>
                <th className="px-4 py-3 text-right">IGST</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono-num dark:divide-slate-800/80">
              {records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center font-sans text-slate-400 dark:text-slate-500">
                    No GST-enabled Tax Invoices recorded for {month}.
                  </td>
                </tr>
              ) : (
                records.map((r) => (
                  <tr key={r.invoiceNo}>
                    <td className="px-4 py-2.5 font-bold text-slate-950 dark:text-white">{r.invoiceNo}</td>
                    <td className="px-4 py-2.5 font-sans text-slate-800 dark:text-slate-200">
                      {r.customerName}{' '}
                      <span className="font-mono-num text-[10px] text-slate-500 dark:text-slate-400">({r.customerGstin})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatINR(r.taxablePaise, false)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(r.cgstPaise, false)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(r.sgstPaise, false)}</td>
                    <td className="px-4 py-2.5 text-right">{formatINR(r.igstPaise, false)}</td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-950 dark:text-white">
                      {formatINR(r.grandTotalPaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Recent Immutable Security Audit Logs
        </h3>
        <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-slate-800/80">
          {logs.map((l) => (
            <div key={l.id} className="flex items-center justify-between py-2">
              <div>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-num text-[10.5px] font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                  {l.action}
                </span>
                <span className="ml-2 text-slate-600 dark:text-slate-400">
                  {l.entityType} ({l.entityId.slice(0, 8)})
                </span>
              </div>
              <span className="font-mono-num text-[11px] text-slate-400 dark:text-slate-500">
                {l.createdAt.replace('T', ' ').slice(0, 19)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
