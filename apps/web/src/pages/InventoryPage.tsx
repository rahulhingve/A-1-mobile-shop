import React, { useCallback, useEffect, useRef, useState } from 'react';
import { formatINR, isValidImei, rupeesToPaise, type ParsedBoxScan } from '@pos/shared';
import { Camera, CheckCircle2, Eye, Minus, Package, Plus, ScanBarcode, Search, ShoppingBag, Smartphone, Upload } from 'lucide-react';
import { CameraBarcodeScanner } from '../components/CameraBarcodeScanner';
import { ActionButton, TableSkeleton, useToast } from '../components/UiPrimitives';
import {
  apiFetch,
  compressImageToBase64,
  type AccessoryDTO,
  type MobileUnitDTO,
  type SessionUser,
  type SoldInventoryItemDTO,
} from '../lib/api';
import { getMemoryCache, readSwrCache, writeSwrCache } from '../lib/cache';
import { scanImeisFromImageFile } from '../lib/ocr';

interface Props {
  user: SessionUser;
  relayedScan?: { imeis: string[]; serialNo: string | null; rawCode: string; scannedByName: string; seq: number } | null;
  onOpenInvoice?: (invoiceId: string) => void;
}

const INPUT_CLASS =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500';

export const InventoryPage: React.FC<Props> = ({ user, relayedScan, onOpenInvoice }) => {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'NEW' | 'ACCESSORY' | 'USED' | 'SOLD'>('NEW');
  const [units, setUnits] = useState<MobileUnitDTO[]>(() => getMemoryCache<MobileUnitDTO[]>('inventory_units') ?? []);
  const [accessories, setAccessories] = useState<AccessoryDTO[]>(
    () => getMemoryCache<AccessoryDTO[]>('inventory_accessories') ?? [],
  );
  const [soldItems, setSoldItems] = useState<SoldInventoryItemDTO[]>(
    () => getMemoryCache<SoldInventoryItemDTO[]>('inventory_sold') ?? [],
  );
  const [soldCategory, setSoldCategory] = useState<'ALL' | 'NEW_MOBILE' | 'USED_MOBILE' | 'ACCESSORY' | 'SERVICE'>('ALL');
  const [loadingList, setLoadingList] = useState(() => !getMemoryCache<MobileUnitDTO[]>('inventory_units'));
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSoldScanner, setShowSoldScanner] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingId, setUploadingId] = useState(false);
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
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

  const refresh = useCallback(async () => {
    try {
      const [uRes, aRes, sRes] = await Promise.all([
        apiFetch<{ units: MobileUnitDTO[] }>('/api/inventory/units'),
        apiFetch<{ accessories: AccessoryDTO[] }>('/api/inventory/accessories'),
        apiFetch<{ items: SoldInventoryItemDTO[] }>('/api/inventory/sold').catch(() => null),
      ]);
      setUnits(uRes.units);
      setAccessories(aRes.accessories);
      writeSwrCache('inventory_units', uRes.units);
      writeSwrCache('inventory_accessories', aRes.accessories);
      if (sRes?.items) {
        setSoldItems(sRes.items);
        writeSwrCache('inventory_sold', sRes.items);
      }
    } catch {
      const cachedUnits = await readSwrCache<MobileUnitDTO[]>('inventory_units');
      const cachedAccs = await readSwrCache<AccessoryDTO[]>('inventory_accessories');
      const cachedSold = await readSwrCache<SoldInventoryItemDTO[]>('inventory_sold');
      if (cachedUnits) setUnits(cachedUnits);
      if (cachedAccs) setAccessories(cachedAccs);
      if (cachedSold) setSoldItems(cachedSold);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!relayedScan || relayedScan.imeis.length === 0) return;
    setImei1(relayedScan.imeis[0] ?? '');
    if (relayedScan.imeis[1]) setImei2(relayedScan.imeis[1]);
    if (relayedScan.serialNo) setSerialNo(relayedScan.serialNo);
    setShowAddModal(true);
    toast.info(`Received IMEI from ${relayedScan.scannedByName}'s phone scanner.`);
  }, [relayedScan, toast]);

  function handleLiveBoxScan(scan: ParsedBoxScan) {
    setShowLiveScanner(false);
    if (scan.imeis[0]) setImei1(scan.imeis[0]);
    if (scan.imeis[1]) setImei2(scan.imeis[1]);
    if (scan.serialNo) setSerialNo(scan.serialNo);
    toast.success(`Scanned ${scan.imeis.length} valid IMEI${scan.imeis.length > 1 ? 's' : ''} from box.`);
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
        toast.success(`Extracted ${imeis.length} valid IMEI${imeis.length > 1 ? 's' : ''} from photo.`);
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
    setUploadingId(true);
    try {
      const dataBase64 = await compressImageToBase64(file, 1000, 0.8);
      const res = await apiFetch<{ key: string }>('/api/media/upload', {
        method: 'POST',
        body: JSON.stringify({ scope: 'owner', dataBase64 }),
      });
      setIdProofKey(res.key);
      toast.success('Seller ID proof uploaded securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ID proof upload failed');
    } finally {
      setUploadingId(false);
    }
  }

  async function handleSaveMobile(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch<{ unit: MobileUnitDTO }>('/api/inventory/units', {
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
      // Immediately prepend into UI & SWR cache (zero wait for full re-fetch!)
      setUnits((prev) => {
        const next = [res.unit, ...prev];
        writeSwrCache('inventory_units', next);
        return next;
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
      toast.success(`${res.unit.brand} ${res.unit.model} added to inventory!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save unit');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAccessory(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch<{ accessory: AccessoryDTO }>('/api/inventory/accessories', {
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
      setAccessories((prev) => {
        const next = [res.accessory, ...prev];
        writeSwrCache('inventory_accessories', next);
        return next;
      });
      setShowAddModal(false);
      setAccSku('');
      setAccName('');
      setAccPurchase('');
      setAccSelling('');
      setAccQty('10');
      toast.success(`${res.accessory.name} added to accessories!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save accessory');
    } finally {
      setSaving(false);
    }
  }

  async function adjustAccStock(id: string, deltaQty: number) {
    setAdjustingId(id);
    // Optimistic UI update with safe rollback on error
    const prevSnapshot = accessories;
    setAccessories((prev) =>
      prev.map((a) => (a.id === id ? { ...a, stockQty: Math.max(0, a.stockQty + deltaQty) } : a)),
    );
    try {
      const res = await apiFetch<{ stockQty: number }>(`/api/inventory/accessories/${id}/stock`, {
        method: 'PATCH',
        body: JSON.stringify({ deltaQty }),
      });
      setAccessories((prev) => {
        const next = prev.map((a) => (a.id === id ? { ...a, stockQty: res.stockQty } : a));
        writeSwrCache('inventory_accessories', next);
        return next;
      });
    } catch (err) {
      setAccessories(prevSnapshot);
      toast.error(err instanceof Error ? err.message : 'Stock adjustment failed');
    } finally {
      setAdjustingId(null);
    }
  }

  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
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

  const visibleSold = soldItems.filter((item) => {
    if (soldCategory !== 'ALL' && item.saleCategory !== soldCategory) return false;
    if (!q) return true;
    return (
      item.description.toLowerCase().includes(q) ||
      item.brand.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.customerName.toLowerCase().includes(q) ||
      item.invoiceNo.toLowerCase().includes(q) ||
      item.imei1.toLowerCase().includes(q) ||
      item.imei2.toLowerCase().includes(q) ||
      item.serialNo.toLowerCase().includes(q) ||
      (qDigits.length >= 3 &&
        (item.customerPhone.includes(qDigits) || item.imei1.includes(qDigits) || item.imei2.includes(qDigits)))
    );
  });
  const soldSummaryValuePaise = visibleSold.reduce((sum, s) => sum + s.lineTotalPaise, 0);
  const soldSummaryQty = visibleSold.reduce((sum, s) => sum + s.qty, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Inventory Management</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Serialized IMEI stock, mobile accessories, second-hand buybacks &amp; searchable Sold Inventory.
          </p>
        </div>
        {subTab !== 'SOLD' && (
          <button
            type="button"
            onClick={() => {
              setError('');
              setShowAddModal(true);
            }}
            className="btn-brand inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-sm"
          >
            <Plus className="h-4 w-4" />
            {subTab === 'ACCESSORY' ? 'Add Accessory' : subTab === 'USED' ? 'Add Second-Hand Phone' : 'Add New Mobile'}
          </button>
        )}
      </div>

      {error && !showAddModal && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#111827]">
          {[
            { id: 'NEW', label: 'New Mobiles (IMEI)' },
            { id: 'ACCESSORY', label: 'Accessories & Parts' },
            { id: 'USED', label: 'Second-Hand / Exchange' },
            { id: 'SOLD', label: `Sold Inventory (${soldItems.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as 'NEW' | 'ACCESSORY' | 'USED' | 'SOLD')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                subTab === t.id
                  ? 'bg-slate-900 text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:text-slate-950 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex w-full items-center gap-1.5 sm:w-80">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                subTab === 'SOLD'
                  ? 'Search sold by name, phone, model, IMEI, bill #...'
                  : 'Search IMEI, brand, model, SKU...'
              }
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-[#111827] dark:text-slate-100"
            />
          </div>
          {subTab === 'SOLD' && (
            <button
              type="button"
              onClick={() => setShowSoldScanner(true)}
              title="Scan IMEI barcode to search Sold Inventory"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <ScanBarcode className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      {loadingList && units.length === 0 && accessories.length === 0 && soldItems.length === 0 ? (
        <TableSkeleton rows={5} cols={4} />
      ) : subTab === 'SOLD' ? (
        <div className="space-y-3">
          {/* Sold Inventory Category Filters & Live Total Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'All Sold' },
                  { id: 'NEW_MOBILE', label: 'New Mobiles' },
                  { id: 'USED_MOBILE', label: 'Second-Hand' },
                  { id: 'ACCESSORY', label: 'Covers & Accessories' },
                  { id: 'SERVICE', label: 'Service / Other' },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setSoldCategory(chip.id)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                    soldCategory === chip.id
                      ? 'badge-brand'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
            <div className="font-mono-num text-xs text-slate-600 dark:text-slate-400">
              Showing <strong className="text-slate-900 dark:text-white">{soldSummaryQty}</strong> item
              {soldSummaryQty !== 1 ? 's' : ''} • Total{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">{formatINR(soldSummaryValuePaise)}</strong>
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                  <th className="px-4 py-3">Sold Item</th>
                  <th className="px-4 py-3">IMEI / Serial</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Bill &amp; Date</th>
                  <th className="px-4 py-3 text-right">Sold Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {visibleSold.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                      <ShoppingBag className="mx-auto mb-2 h-6 w-6 opacity-40" />
                      {q || soldCategory !== 'ALL'
                        ? 'No sold items match your search or category filter.'
                        : 'No sold items recorded yet. Items appear here automatically after billing.'}
                    </td>
                  </tr>
                ) : (
                  visibleSold.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{item.description}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                              item.saleCategory === 'NEW_MOBILE'
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                                : item.saleCategory === 'USED_MOBILE'
                                  ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                  : item.saleCategory === 'ACCESSORY'
                                    ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/70 dark:text-purple-300'
                                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {item.saleCategory === 'NEW_MOBILE'
                              ? 'New Mobile'
                              : item.saleCategory === 'USED_MOBILE'
                                ? 'Second-Hand'
                                : item.saleCategory === 'ACCESSORY'
                                  ? 'Accessory'
                                  : 'Service'}
                          </span>
                          {item.directSale && (
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Direct
                            </span>
                          )}
                        </div>
                        {(item.color || item.ramStorage) && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {[item.color, item.ramStorage].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[11.5px]">
                        {item.imei1 ? (
                          <>
                            <div className="font-semibold text-slate-800 dark:text-slate-200">{item.imei1}</div>
                            {item.imei2 && <div className="text-slate-500 dark:text-slate-400">{item.imei2}</div>}
                          </>
                        ) : item.serialNo ? (
                          <div className="text-slate-700 dark:text-slate-300">{item.serialNo}</div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{item.customerName}</div>
                        <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                          +91 {item.customerPhone}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-num font-bold text-slate-900 dark:text-white">{item.invoiceNo}</span>
                          {onOpenInvoice && (
                            <button
                              type="button"
                              onClick={() => onOpenInvoice(item.invoiceId)}
                              title="Open original bill"
                              className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-400"
                            >
                              <Eye className="h-3 w-3" /> Bill
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.billedAt.slice(0, 10)}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num">
                        <div className="font-bold text-slate-950 dark:text-white">{formatINR(item.lineTotalPaise)}</div>
                        {item.qty > 1 && (
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                            {item.qty} × {formatINR(item.unitRatePaise)}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : subTab !== 'ACCESSORY' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">IMEI 1 / IMEI 2</th>
                <th className="px-4 py-3">Status</th>
                {user.role === 'OWNER' && <th className="px-4 py-3 text-right">Purchase (Cost)</th>}
                <th className="px-4 py-3 text-right">Selling Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleUnits.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                    <Smartphone className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    No mobile stock found. Click &quot;Add&quot; to record your first handset.
                  </td>
                </tr>
              ) : (
                visibleUnits.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {u.brand} {u.model}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {[u.color, u.ramStorage, u.unitType !== 'NEW' ? u.unitType : null].filter(Boolean).join(' • ')}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-[11.5px]">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{u.imei1}</div>
                      {u.imei2 && <div className="text-slate-500 dark:text-slate-400">{u.imei2}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          u.status === 'IN_STOCK'
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'border border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    {user.role === 'OWNER' && (
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600 dark:text-slate-400">
                        {u.purchasePricePaise !== undefined ? formatINR(u.purchasePricePaise) : '—'}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950 dark:text-white">
                      {formatINR(u.sellingPricePaise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                <th className="px-4 py-3">Accessory / SKU</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-center">In Stock</th>
                {user.role === 'OWNER' && <th className="px-4 py-3 text-right">Cost</th>}
                <th className="px-4 py-3 text-right">Selling Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleAccs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400 dark:text-slate-500">
                    <Package className="mx-auto mb-2 h-6 w-6 opacity-40" />
                    No accessories added yet.
                  </td>
                </tr>
              ) : (
                visibleAccs.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{a.name}</div>
                      <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">SKU: {a.sku}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-400">{a.category}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          disabled={adjustingId === a.id || a.stockQty <= 0}
                          onClick={() => void adjustAccStock(a.id, -1)}
                          className="rounded border border-slate-200 p-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                          title="Decrease stock"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span
                          className={`min-w-8 text-center font-mono-num font-bold ${
                            a.stockQty <= a.lowStockThreshold
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {a.stockQty}
                        </span>
                        <button
                          type="button"
                          disabled={adjustingId === a.id}
                          onClick={() => void adjustAccStock(a.id, 1)}
                          className="rounded border border-slate-200 p-1 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                          title="Restock +1"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    {user.role === 'OWNER' && (
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600 dark:text-slate-400">
                        {a.purchasePricePaise !== undefined ? formatINR(a.purchasePricePaise) : '—'}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-950 dark:text-white">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]">
          <div className="animate-pos-slide-up max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#111827] sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-950 dark:text-white">
                {subTab === 'ACCESSORY'
                  ? 'Add Mobile Accessory'
                  : subTab === 'USED'
                    ? 'Add Second-Hand / Buyback Phone'
                    : 'Add New Smartphone (IMEI)'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                Close
              </button>
            </div>

            {error && (
              <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
                {error}
              </div>
            )}

            {subTab !== 'ACCESSORY' ? (
              <form onSubmit={handleSaveMobile} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-900/70">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Scan IMEI Directly from Box (Camera)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      Photo OCR
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Brand *</label>
                    <input
                      required
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      placeholder="e.g., Samsung / Vivo"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Model *</label>
                    <input
                      required
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="e.g., Galaxy A15 5G"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Color</label>
                    <input value={color} onChange={(e) => setColor(e.target.value)} placeholder="Black / Blue" className={INPUT_CLASS} />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">RAM / Storage</label>
                    <input
                      value={ramStorage}
                      onChange={(e) => setRamStorage(e.target.value)}
                      placeholder="6/128 GB"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <span>IMEI 1 (15 digits) *</span>
                      {imei1.length === 15 && (
                        <span className={isValidImei(imei1) ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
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
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">IMEI 2 (Optional)</label>
                    <input
                      maxLength={15}
                      value={imei2}
                      onChange={(e) => setImei2(e.target.value.replace(/\D/g, ''))}
                      placeholder="15-digit IMEI 2"
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Purchase Price (₹) *
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={purchaseRupees}
                      onChange={(e) => setPurchaseRupees(e.target.value)}
                      placeholder="Cost in ₹"
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Selling Price (₹) *
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={sellingRupees}
                      onChange={(e) => setSellingRupees(e.target.value)}
                      placeholder="Sale price in ₹"
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                </div>

                {subTab === 'USED' ? (
                  <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/70">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Condition Notes
                      </label>
                      <input
                        value={conditionNotes}
                        onChange={(e) => setConditionNotes(e.target.value)}
                        placeholder="Screen OK, battery 88%, box available"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        {idProofKey ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Seller ID Proof Uploaded
                          </span>
                        ) : (
                          'Seller ID Proof Photo (Aadhaar/Voter ID)'
                        )}
                      </span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        <Upload className="h-3.5 w-3.5" />
                        {uploadingId ? 'Uploading...' : 'Upload Private ID'}
                        <input type="file" accept="image/*" onChange={handleUploadIdProof} className="hidden" />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Supplier / Distributor (Owner-only)
                    </label>
                    <input
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="Distributor name"
                      className={INPUT_CLASS}
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <ActionButton type="submit" loading={saving} loadingText="Saving..." className="px-4 py-2 text-xs">
                    Save to Inventory
                  </ActionButton>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveAccessory} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">SKU Code *</label>
                    <input
                      required
                      value={accSku}
                      onChange={(e) => setAccSku(e.target.value.toUpperCase())}
                      placeholder="ACC-GLASS-01"
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Category</label>
                    <select value={accCategory} onChange={(e) => setAccCategory(e.target.value)} className={INPUT_CLASS}>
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
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Item Name *</label>
                  <input
                    required
                    value={accName}
                    onChange={(e) => setAccName(e.target.value)}
                    placeholder="e.g., 20W Fast Type-C Charger"
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Cost (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accPurchase}
                      onChange={(e) => setAccPurchase(e.target.value)}
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Sell (₹) *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accSelling}
                      onChange={(e) => setAccSelling(e.target.value)}
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Opening Qty *
                    </label>
                    <input
                      type="number"
                      required
                      min={0}
                      value={accQty}
                      onChange={(e) => setAccQty(e.target.value)}
                      className={`${INPUT_CLASS} font-mono-num`}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                  <ActionButton type="submit" loading={saving} loadingText="Saving..." className="px-4 py-2 text-xs">
                    Save Accessory
                  </ActionButton>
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

      {showSoldScanner && (
        <CameraBarcodeScanner
          title="Scan Phone Box IMEI to Search Sold Inventory"
          mode="single"
          relayTarget="INVENTORY"
          onResult={(scan) => {
            setShowSoldScanner(false);
            const code = scan.imeis[0] || scan.serialNo || scan.rawCode;
            if (code) {
              setSearch(code);
              toast.success(`Searching Sold Inventory for ${code}`);
            }
          }}
          onClose={() => setShowSoldScanner(false)}
        />
      )}
    </div>
  );
};
