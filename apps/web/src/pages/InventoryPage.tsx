import React, { useEffect, useRef, useState } from 'react';
import { formatINR, isValidImei, rupeesToPaise, type ParsedBoxScan } from '@pos/shared';
import { Camera, CheckCircle2, Minus, Package, Plus, ScanBarcode, Search, Smartphone, Upload } from 'lucide-react';
import { CameraBarcodeScanner } from '../components/CameraBarcodeScanner';
import {
  apiFetch,
  compressImageToBase64,
  type AccessoryDTO,
  type MobileUnitDTO,
  type SessionUser,
} from '../lib/api';
import { scanImeisFromImageFile } from '../lib/ocr';
import { loadOfflineCache, saveOfflineCache } from '../lib/offline';

interface Props {
  user: SessionUser;
  relayedScan?: { imeis: string[]; serialNo: string | null; rawCode: string; scannedByName: string; seq: number } | null;
}

export const InventoryPage: React.FC<Props> = ({ user, relayedScan }) => {
  const [subTab, setSubTab] = useState<'NEW' | 'ACCESSORY' | 'USED'>('NEW');
  const [units, setUnits] = useState<MobileUnitDTO[]>([]);
  const [accessories, setAccessories] = useState<AccessoryDTO[]>([]);
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  // New/Used Mobile Form
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [color, setColor] = useState('');
  const [ramStorage, setRamStorage] = useState('');
  const [imei1, setImei1] = useState('');
  const [imei2, setImei2] = useState('');
  const [serialNo, setSerialNo] = useState('');
  const [showLiveScanner, setShowLiveScanner] = useState(false);
  const [purchaseRupees, setPurchaseRupees] = useState('');
  const [sellingRupees, setSellingRupees] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [conditionNotes, setConditionNotes] = useState('');
  const [idProofKey, setIdProofKey] = useState('');
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const ocrInputRef = useRef<HTMLInputElement>(null);

  // Accessory Form
  const [accSku, setAccSku] = useState('');
  const [accCategory, setAccCategory] = useState('COVER');
  const [accName, setAccName] = useState('');
  const [accPurchase, setAccPurchase] = useState('');
  const [accSelling, setAccSelling] = useState('');
  const [accQty, setAccQty] = useState('10');

  async function refresh() {
    try {
      const [uRes, aRes] = await Promise.all([
        apiFetch<{ units: MobileUnitDTO[] }>('/api/inventory/units'),
        apiFetch<{ accessories: AccessoryDTO[] }>('/api/inventory/accessories'),
      ]);
      setUnits(uRes.units);
      setAccessories(aRes.accessories);
      await saveOfflineCache('inventory_units', uRes.units);
      await saveOfflineCache('inventory_accessories', aRes.accessories);
    } catch {
      const cachedUnits = await loadOfflineCache<MobileUnitDTO[]>('inventory_units');
      const cachedAccs = await loadOfflineCache<AccessoryDTO[]>('inventory_accessories');
      if (cachedUnits) setUnits(cachedUnits);
      if (cachedAccs) setAccessories(cachedAccs);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  // Auto-fill IMEI fields when scanned remotely from Phone-to-PC bridge!
  useEffect(() => {
    if (!relayedScan || relayedScan.imeis.length === 0) return;
    setImei1(relayedScan.imeis[0] ?? '');
    if (relayedScan.imeis[1]) setImei2(relayedScan.imeis[1]);
    if (relayedScan.serialNo) setSerialNo(relayedScan.serialNo);
    setShowAddModal(true);
    setStatusMsg(`Received IMEI from ${relayedScan.scannedByName}'s phone scanner.`);
  }, [relayedScan]);

  function handleLiveBoxScan(scan: ParsedBoxScan) {
    setShowLiveScanner(false);
    if (scan.imeis[0]) setImei1(scan.imeis[0]);
    if (scan.imeis[1]) setImei2(scan.imeis[1]);
    if (scan.serialNo) setSerialNo(scan.serialNo);
    setStatusMsg(
      `Scanned ${scan.imeis.length} valid IMEI${scan.imeis.length > 1 ? 's' : ''} directly from box${scan.serialNo ? ` (S/N: ${scan.serialNo})` : ''}.`,
    );
  }

  async function handleOcrPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setOcrProgress(5);
    try {
      const { imeis } = await scanImeisFromImageFile(file, (pct) => setOcrProgress(pct));
      if (imeis.length === 0) {
        setError('Could not read a valid 15-digit IMEI from photo. Please take a sharper box sticker photo or enter manually.');
      } else {
        setImei1(imeis[0] ?? '');
        if (imeis[1]) setImei2(imeis[1]);
        setStatusMsg(`Extracted ${imeis.length} valid IMEI${imeis.length > 1 ? 's' : ''} from photo.`);
      }
    } catch {
      setError('Photo OCR failed. Please enter IMEI manually.');
    } finally {
      setOcrProgress(null);
      if (ocrInputRef.current) ocrInputRef.current.value = '';
    }
  }

  async function handleUploadIdProof(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataBase64 = await compressImageToBase64(file, 1000, 0.8);
      const res = await apiFetch<{ key: string }>('/api/media/upload', {
        method: 'POST',
        body: JSON.stringify({ scope: 'owner', dataBase64 }),
      });
      setIdProofKey(res.key);
      setStatusMsg('Seller ID proof uploaded securely (Owner-only private storage).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ID proof upload failed');
    }
  }

  async function handleSaveMobile(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/inventory/units', {
        method: 'POST',
        body: JSON.stringify({
          unitType: subTab === 'USED' ? 'SECONDHAND' : 'NEW',
          brand,
          model,
          color,
          ramStorage,
          imei1,
          imei2: imei2 || undefined,
          serialNo: serialNo || undefined,
          supplierName,
          purchasePricePaise: rupeesToPaise(Number(purchaseRupees) || 0),
          sellingPricePaise: rupeesToPaise(Number(sellingRupees) || 0),
          warrantyMonths: subTab === 'USED' ? 0 : 12,
          conditionNotes,
          buybackIdProofKey: idProofKey || undefined,
        }),
      });
      setShowAddModal(false);
      setBrand('');
      setModel('');
      setColor('');
      setRamStorage('');
      setImei1('');
      setImei2('');
      setSerialNo('');
      setPurchaseRupees('');
      setSellingRupees('');
      setSupplierName('');
      setConditionNotes('');
      setIdProofKey('');
      setStatusMsg('Mobile unit added to stock.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save unit');
    }
  }

  async function handleSaveAccessory(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/inventory/accessories', {
        method: 'POST',
        body: JSON.stringify({
          sku: accSku,
          category: accCategory,
          name: accName,
          purchasePricePaise: rupeesToPaise(Number(accPurchase) || 0),
          sellingPricePaise: rupeesToPaise(Number(accSelling) || 0),
          stockQty: Math.max(0, Number(accQty) || 0),
        }),
      });
      setShowAddModal(false);
      setAccSku('');
      setAccName('');
      setAccPurchase('');
      setAccSelling('');
      setAccQty('10');
      setStatusMsg('Accessory added.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save accessory');
    }
  }

  async function adjustAccStock(id: string, deltaQty: number) {
    try {
      await apiFetch(`/api/inventory/accessories/${id}/stock`, {
        method: 'PATCH',
        body: JSON.stringify({ deltaQty }),
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock adjustment failed');
    }
  }

  const q = search.trim().toLowerCase();
  const visibleUnits = units.filter((u) => {
    const matchTab = subTab === 'NEW' ? u.unitType === 'NEW' : u.unitType !== 'NEW';
    if (!matchTab) return false;
    if (!q) return true;
    return (
      u.imei1.includes(q) ||
      u.imei2.includes(q) ||
      u.brand.toLowerCase().includes(q) ||
      u.model.toLowerCase().includes(q)
    );
  });

  const visibleAccs = accessories.filter(
    (a) => !q || a.name.toLowerCase().includes(q) || a.sku.toLowerCase().includes(q) || a.category.toLowerCase().includes(q),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950">Inventory Management</h2>
          <p className="text-xs text-slate-500">Serialized IMEI stock, mobile accessories, and second-hand buybacks.</p>
        </div>
        <button
          onClick={() => {
            setError('');
            setShowAddModal(true);
          }}
          className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
        >
          <Plus className="h-4 w-4" />
          {subTab === 'ACCESSORY' ? 'Add Accessory' : subTab === 'USED' ? 'Add Second-Hand Phone' : 'Add New Mobile'}
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <span>{statusMsg}</span>
          <button onClick={() => setStatusMsg('')} className="text-emerald-700 underline">
            Dismiss
          </button>
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">{error}</div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
          {[
            { id: 'NEW', label: 'New Mobiles (IMEI)' },
            { id: 'ACCESSORY', label: 'Accessories & Parts' },
            { id: 'USED', label: 'Second-Hand / Exchange' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id as 'NEW' | 'ACCESSORY' | 'USED')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-950'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search IMEI, brand, model, SKU..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Table */}
      {subTab !== 'ACCESSORY' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">IMEI 1 / IMEI 2</th>
                <th className="px-4 py-3">Status</th>
                {user.role === 'OWNER' && <th className="px-4 py-3 text-right">Purchase (Cost)</th>}
                <th className="px-4 py-3 text-right">Selling Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleUnits.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    <Smartphone className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    No mobile stock found. Click &quot;Add&quot; to record your first handset.
                  </td>
                </tr>
              ) : (
                visibleUnits.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {u.brand} {u.model}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {[u.color, u.ramStorage, u.unitType !== 'NEW' ? u.unitType : null].filter(Boolean).join(' • ')}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-[11.5px]">
                      <div className="font-semibold text-slate-800">{u.imei1}</div>
                      {u.imei2 && <div className="text-slate-500">{u.imei2}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          u.status === 'IN_STOCK'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    {user.role === 'OWNER' && (
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600">
                        {u.purchasePricePaise !== undefined ? formatINR(u.purchasePricePaise) : '—'}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950">
                      {formatINR(u.sellingPricePaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Accessory / SKU</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-center">In Stock</th>
                {user.role === 'OWNER' && <th className="px-4 py-3 text-right">Cost</th>}
                <th className="px-4 py-3 text-right">Selling Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleAccs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    <Package className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    No accessories added yet.
                  </td>
                </tr>
              ) : (
                visibleAccs.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{a.name}</div>
                      <div className="font-mono-num text-[11px] text-slate-500">SKU: {a.sku}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{a.category}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => adjustAccStock(a.id, -1)}
                          className="rounded border border-slate-200 p-1 hover:bg-slate-100"
                          title="Decrease stock"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span
                          className={`min-w-8 text-center font-mono-num font-bold ${
                            a.stockQty <= a.lowStockThreshold ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {a.stockQty}
                        </span>
                        <button
                          onClick={() => adjustAccStock(a.id, 1)}
                          className="rounded border border-slate-200 p-1 hover:bg-slate-100"
                          title="Restock +1"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    {user.role === 'OWNER' && (
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600">
                        {a.purchasePricePaise !== undefined ? formatINR(a.purchasePricePaise) : '—'}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950">
                      {formatINR(a.sellingPricePaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[1px]">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-950">
                {subTab === 'ACCESSORY'
                  ? 'Add Mobile Accessory'
                  : subTab === 'USED'
                    ? 'Add Second-Hand / Buyback Phone'
                    : 'Add New Smartphone (IMEI)'}
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-xs font-semibold text-slate-500 hover:text-slate-900">
                Close
              </button>
            </div>

            {subTab !== 'ACCESSORY' ? (
              <form onSubmit={handleSaveMobile} className="space-y-3">
                {/* Live Camera Barcode/QR Scanner + Offline Photo OCR Fallback */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">Scan IMEI Directly from Box (Camera)</div>
                    <div className="text-[11px] text-slate-500">
                      {ocrProgress !== null
                        ? `Reading photo OCR... ${ocrProgress}%`
                        : 'Works on laptop webcam & mobile camera (Barcode, QR & Photo OCR).'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowLiveScanner(true)}
                      className="btn-brand inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      <ScanBarcode className="h-3.5 w-3.5" />
                      Live Scan
                    </button>
                    <input
                      ref={ocrInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleOcrPhoto}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={ocrProgress !== null}
                      onClick={() => ocrInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      Photo OCR
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Brand *</label>
                    <input
                      required
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      placeholder="e.g., Samsung / Vivo"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Model *</label>
                    <input
                      required
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="e.g., Galaxy A15 5G"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Color</label>
                    <input
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      placeholder="Black / Blue"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">RAM / Storage</label>
                    <input
                      value={ramStorage}
                      onChange={(e) => setRamStorage(e.target.value)}
                      placeholder="6/128 GB"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>IMEI 1 (15 digits) *</span>
                      {imei1.length === 15 && (
                        <span className={isValidImei(imei1) ? 'text-emerald-600' : 'text-rose-600'}>
                          {isValidImei(imei1) ? '✓ Valid' : '✗ Bad Checksum'}
                        </span>
                      )}
                    </label>
                    <input
                      required
                      maxLength={15}
                      value={imei1}
                      onChange={(e) => setImei1(e.target.value.replace(/\D/g, ''))}
                      placeholder="15-digit IMEI 1"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">IMEI 2 (Optional)</label>
                    <input
                      maxLength={15}
                      value={imei2}
                      onChange={(e) => setImei2(e.target.value.replace(/\D/g, ''))}
                      placeholder="15-digit IMEI 2"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Purchase Price (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={purchaseRupees}
                      onChange={(e) => setPurchaseRupees(e.target.value)}
                      placeholder="Cost in ₹"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Selling Price (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={sellingRupees}
                      onChange={(e) => setSellingRupees(e.target.value)}
                      placeholder="Sale price in ₹"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                </div>

                {subTab === 'USED' ? (
                  <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">Condition Notes</label>
                      <input
                        value={conditionNotes}
                        onChange={(e) => setConditionNotes(e.target.value)}
                        placeholder="Screen OK, battery 88%, box available"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700">
                        {idProofKey ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Seller ID Proof Uploaded
                          </span>
                        ) : (
                          'Seller ID Proof Photo (Aadhaar/Voter ID)'
                        )}
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                        <Upload className="h-3.5 w-3.5" />
                        Upload Private ID
                        <input type="file" accept="image/*" onChange={handleUploadIdProof} className="hidden" />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Supplier / Distributor (Owner-only)</label>
                    <input
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="Distributor name"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-brand rounded-lg px-4 py-2 text-xs font-semibold">
                    Save to Inventory
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveAccessory} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">SKU Code *</label>
                    <input
                      required
                      value={accSku}
                      onChange={(e) => setAccSku(e.target.value.toUpperCase())}
                      placeholder="ACC-GLASS-01"
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Category</label>
                    <select
                      value={accCategory}
                      onChange={(e) => setAccCategory(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="COVER">Back Cover</option>
                      <option value="GLASS">Tempered Glass</option>
                      <option value="CHARGER">Charger / Adapter</option>
                      <option value="CABLE">USB / Type-C Cable</option>
                      <option value="AUDIO">Earphones / Neckband</option>
                      <option value="POWERBANK">Power Bank</option>
                      <option value="SPARE_PART">Repair Spare Part</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Item Name *</label>
                  <input
                    required
                    value={accName}
                    onChange={(e) => setAccName(e.target.value)}
                    placeholder="e.g., 20W Fast Type-C Charger"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Cost (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accPurchase}
                      onChange={(e) => setAccPurchase(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Sell (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accSelling}
                      onChange={(e) => setAccSelling(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">Opening Qty *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accQty}
                      onChange={(e) => setAccQty(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono-num text-sm"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-brand rounded-lg px-4 py-2 text-xs font-semibold">
                    Save Accessory
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {showLiveScanner && (
        <CameraBarcodeScanner
          title="Scan New Mobile Box (IMEI 1 & IMEI 2)"
          mode="dual-imei"
          relayTarget="INVENTORY"
          onResult={handleLiveBoxScan}
          onClose={() => setShowLiveScanner(false)}
        />
      )}
    </div>
  );
};
