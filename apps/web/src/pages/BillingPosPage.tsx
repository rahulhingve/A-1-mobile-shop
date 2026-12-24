import React, { useEffect, useMemo, useState } from 'react';
import {
  calculateBill,
  formatINR,
  isValidImei,
  rupeesToPaise,
  type BillTheme,
  type PaperSize,
  type ParsedBoxScan,
  type QrMode,
  type SignMode,
} from '@pos/shared';
import { ArrowLeftRight, Plus, Printer, Receipt, ScanBarcode, Search, Trash2, WifiOff } from 'lucide-react';
import { CameraBarcodeScanner } from '../components/CameraBarcodeScanner';
import {
  apiFetch,
  type AccessoryDTO,
  type MobileUnitDTO,
  type ShopSettingsDTO,
} from '../lib/api';
import { loadOfflineCache, queueOfflineInvoice } from '../lib/offline';

interface CartLine {
  key: string;
  itemKind: 'MOBILE' | 'ACCESSORY' | 'EXCHANGE_CREDIT' | 'CUSTOM';
  inventoryUnitId?: string;
  accessoryId?: string;
  description: string;
  hsnCode: string;
  qty: number;
  unitRatePaise: number;
  gstRatePercent: number;
  meta?: {
    brand?: string;
    model?: string;
    color?: string;
    ramStorage?: string;
    imei1?: string;
    imei2?: string;
    warrantyMonths?: number;
  };
}

interface Props {
  settings: ShopSettingsDTO;
  online: boolean;
  relayedScan?: { imeis: string[]; serialNo: string | null; rawCode: string; scannedByName: string; seq: number } | null;
  onInvoiceCreated: (invoiceId: string) => void;
  onOutboxChanged: () => void;
}

export const BillingPosPage: React.FC<Props> = ({ settings, online, relayedScan, onInvoiceCreated, onOutboxChanged }) => {
  const [units, setUnits] = useState<MobileUnitDTO[]>([]);
  const [accessories, setAccessories] = useState<AccessoryDTO[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);

  // Customer Details
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custGstin, setCustGstin] = useState('');

  // Exchange Old Phone Inline Drawer
  const [showExchange, setShowExchange] = useState(false);
  const [exBrand, setExBrand] = useState('');
  const [exModel, setExModel] = useState('');
  const [exImei, setExImei] = useState('');
  const [exValueRupees, setExValueRupees] = useState('');

  // Payment Split & Udhar / Shop EMI
  const [discountRupees, setDiscountRupees] = useState('0');
  const [cashRupees, setCashRupees] = useState('');
  const [upiRupees, setUpiRupees] = useState('');
  const [upiRef, setUpiRef] = useState('');
  const [cardRupees, setCardRupees] = useState('');
  const [udharDueDate, setUdharDueDate] = useState('');
  const [enableEmi, setEnableEmi] = useState(false);
  const [emiMonths, setEmiMonths] = useState('3');

  // Per-Bill Customizable Toggles (initialized from Manish's Shop Settings defaults!)
  const [isGstInvoice, setIsGstInvoice] = useState(settings.defaultGstEnabled);
  const [gstMode, setGstMode] = useState<'INCLUSIVE' | 'EXCLUSIVE'>(settings.defaultGstMode);
  const [billTheme, setBillTheme] = useState<BillTheme>(settings.defaultTheme);
  const [paperSize, setPaperSize] = useState<PaperSize>(settings.defaultPaperSize);
  const [signMode, setSignMode] = useState<SignMode>(settings.defaultSignMode);
  const [qrMode, setQrMode] = useState<QrMode>(settings.defaultQrMode);
  const [primaryColor, setPrimaryColor] = useState(settings.primaryColor);
  const [sendToShopPrintQueue, setSendToShopPrintQueue] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [offlineBanner, setOfflineBanner] = useState('');
  const [scannerMode, setScannerMode] = useState<'CART' | 'EXCHANGE' | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const [uRes, aRes] = await Promise.all([
          apiFetch<{ units: MobileUnitDTO[] }>('/api/inventory/units?status=IN_STOCK'),
          apiFetch<{ accessories: AccessoryDTO[] }>('/api/inventory/accessories'),
        ]);
        setUnits(uRes.units);
        setAccessories(aRes.accessories.filter((a) => a.stockQty > 0));
      } catch {
        const cu = await loadOfflineCache<MobileUnitDTO[]>('inventory_units');
        const ca = await loadOfflineCache<AccessoryDTO[]>('inventory_accessories');
        if (cu) setUnits(cu.filter((u) => u.status === 'IN_STOCK'));
        if (ca) setAccessories(ca.filter((a) => a.stockQty > 0));
      }
    }
    void load();
  }, []);

  const paidTotalPaise =
    rupeesToPaise(Number(cashRupees) || 0) +
    rupeesToPaise(Number(upiRupees) || 0) +
    rupeesToPaise(Number(cardRupees) || 0);

  const calc = useMemo(
    () =>
      calculateBill({
        items: cart.map((c) => ({
          itemKind: c.itemKind,
          hsnCode: c.hsnCode,
          qty: c.qty,
          unitRatePaise: c.unitRatePaise,
          gstRatePercent: c.gstRatePercent,
        })),
        isGstInvoice,
        gstMode,
        shopStateCode: settings.stateCode || '09',
        placeOfSupply: custGstin.length >= 2 ? custGstin.slice(0, 2) : settings.stateCode || '09',
        discountPaise: rupeesToPaise(Number(discountRupees) || 0),
        paidTotalPaise,
      }),
    [cart, isGstInvoice, gstMode, settings.stateCode, custGstin, discountRupees, paidTotalPaise],
  );

  const handleScannedItemForCart = React.useCallback(
    (scan: ParsedBoxScan, sourceNote?: string) => {
      setError('');
      // 1. Match in-stock mobile by IMEI 1 or IMEI 2
      if (scan.imeis.length > 0) {
        const matchedUnit = units.find(
          (u) => scan.imeis.includes(u.imei1) || (u.imei2 && scan.imeis.includes(u.imei2)),
        );
        if (matchedUnit) {
          setCart((prev) => {
            if (prev.some((c) => c.inventoryUnitId === matchedUnit.id)) return prev;
            return [
              ...prev,
              {
                key: `mob-${matchedUnit.id}`,
                itemKind: 'MOBILE',
                inventoryUnitId: matchedUnit.id,
                description: `${matchedUnit.brand} ${matchedUnit.model}${
                  matchedUnit.color || matchedUnit.ramStorage
                    ? ` (${[matchedUnit.color, matchedUnit.ramStorage].filter(Boolean).join(', ')})`
                    : ''
                }`,
                hsnCode: matchedUnit.hsnCode || '8517',
                qty: 1,
                unitRatePaise: matchedUnit.sellingPricePaise,
                gstRatePercent: 18,
                meta: {
                  brand: matchedUnit.brand,
                  model: matchedUnit.model,
                  color: matchedUnit.color,
                  ramStorage: matchedUnit.ramStorage,
                  imei1: matchedUnit.imei1,
                  imei2: matchedUnit.imei2,
                  warrantyMonths: matchedUnit.warrantyMonths,
                },
              },
            ];
          });
          setOfflineBanner(
            `Added ${matchedUnit.brand} ${matchedUnit.model} (IMEI: ${matchedUnit.imei1}) to bill${sourceNote ? ` via ${sourceNote}` : ''}.`,
          );
          return;
        }
        setError(`Scanned IMEI (${scan.imeis[0]}) is not in available IN_STOCK inventory. Add it to Inventory first.`);
        return;
      }

      // 2. Otherwise match accessory by exact SKU
      const cleanSku = scan.rawCode.trim().toLowerCase();
      const matchedAcc = accessories.find((a) => a.sku.toLowerCase() === cleanSku);
      if (matchedAcc) {
        setCart((prev) => {
          const idx = prev.findIndex((c) => c.accessoryId === matchedAcc.id);
          if (idx >= 0) {
            return prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + 1 } : item));
          }
          return [
            ...prev,
            {
              key: `acc-${matchedAcc.id}`,
              itemKind: 'ACCESSORY',
              accessoryId: matchedAcc.id,
              description: matchedAcc.name,
              hsnCode: matchedAcc.hsnCode || '8504',
              qty: 1,
              unitRatePaise: matchedAcc.sellingPricePaise,
              gstRatePercent: matchedAcc.gstRatePercent,
            },
          ];
        });
        setOfflineBanner(`Added accessory ${matchedAcc.name} to bill.`);
        return;
      }

      setStockSearch(scan.rawCode);
      setError(`No exact stock match for "${scan.rawCode}". Showing search results below.`);
    },
    [units, accessories],
  );

  // Auto-add scanned box when sent remotely from Phone-to-PC scan relay!
  useEffect(() => {
    if (!relayedScan) return;
    handleScannedItemForCart(
      { imeis: relayedScan.imeis, serialNo: relayedScan.serialNo, rawCode: relayedScan.rawCode },
      `${relayedScan.scannedByName}'s phone`,
    );
  }, [relayedScan, handleScannedItemForCart]);

  function addMobileToCart(u: MobileUnitDTO) {
    if (cart.some((c) => c.inventoryUnitId === u.id)) return;
    setCart((prev) => [
      ...prev,
      {
        key: `mob-${u.id}`,
        itemKind: 'MOBILE',
        inventoryUnitId: u.id,
        description: `${u.brand} ${u.model}${u.color || u.ramStorage ? ` (${[u.color, u.ramStorage].filter(Boolean).join(', ')})` : ''}`,
        hsnCode: u.hsnCode || '8517',
        qty: 1,
        unitRatePaise: u.sellingPricePaise,
        gstRatePercent: 18,
        meta: {
          brand: u.brand,
          model: u.model,
          color: u.color,
          ramStorage: u.ramStorage,
          imei1: u.imei1,
          imei2: u.imei2,
          warrantyMonths: u.warrantyMonths,
        },
      },
    ]);
    setStockSearch('');
  }

  function addAccessoryToCart(a: AccessoryDTO) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.accessoryId === a.id);
      if (idx >= 0) {
        return prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + 1 } : item));
      }
      return [
        ...prev,
        {
          key: `acc-${a.id}`,
          itemKind: 'ACCESSORY',
          accessoryId: a.id,
          description: a.name,
          hsnCode: a.hsnCode || '8504',
          qty: 1,
          unitRatePaise: a.sellingPricePaise,
          gstRatePercent: a.gstRatePercent,
        },
      ];
    });
    setStockSearch('');
  }

  function addExchangeLine() {
    const val = Number(exValueRupees) || 0;
    if (!exModel.trim() || val <= 0) {
      setError('Enter exchanged phone model and positive exchange value.');
      return;
    }
    if (exImei && !isValidImei(exImei)) {
      setError('Exchanged phone IMEI fails 15-digit Luhn checksum.');
      return;
    }
    setCart((prev) => [
      ...prev,
      {
        key: `ex-${Date.now()}`,
        itemKind: 'EXCHANGE_CREDIT',
        description: `Old Phone Exchange — ${exBrand ? `${exBrand} ` : ''}${exModel}`,
        hsnCode: '8517',
        qty: 1,
        unitRatePaise: rupeesToPaise(val),
        gstRatePercent: 0,
        meta: { brand: exBrand, model: exModel, imei1: exImei || undefined },
      },
    ]);
    setExBrand('');
    setExModel('');
    setExImei('');
    setExValueRupees('');
    setShowExchange(false);
    setError('');
  }

  async function handleCreateBill(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setOfflineBanner('');
    if (cart.length === 0) {
      setError('Add at least one item to generate a bill.');
      return;
    }

    const paymentsPayload: Array<{ method: string; amountPaise: number; referenceNo?: string }> = [];
    if (Number(cashRupees) > 0) paymentsPayload.push({ method: 'CASH', amountPaise: rupeesToPaise(Number(cashRupees)) });
    if (Number(upiRupees) > 0)
      paymentsPayload.push({ method: 'UPI', amountPaise: rupeesToPaise(Number(upiRupees)), referenceNo: upiRef });
    if (Number(cardRupees) > 0) paymentsPayload.push({ method: 'CARD', amountPaise: rupeesToPaise(Number(cardRupees)) });

    const payload: Record<string, unknown> = {
      invoiceType: 'SALE',
      deviceOrigin: 'WEB',
      customer: {
        name: custName,
        phone: custPhone,
        address: custAddress,
        gstin: custGstin,
      },
      items: cart.map((c) => ({
        itemKind: c.itemKind,
        inventoryUnitId: c.inventoryUnitId,
        accessoryId: c.accessoryId,
        description: c.description,
        hsnCode: c.hsnCode,
        qty: c.qty,
        unitRatePaise: c.unitRatePaise,
        gstRatePercent: c.gstRatePercent,
        meta: c.meta,
      })),
      discountPaise: rupeesToPaise(Number(discountRupees) || 0),
      isGstInvoice,
      gstMode,
      placeOfSupply: custGstin.length >= 2 ? custGstin.slice(0, 2) : settings.stateCode || '09',
      billTheme,
      paperSize,
      signMode,
      qrMode,
      primaryColor,
      payments: paymentsPayload,
      udharDueDate,
      emiPlan:
        enableEmi && calc.balanceDuePaise > 0
          ? {
              installmentCount: Math.max(1, Number(emiMonths) || 3),
              frequency: 'MONTHLY',
              firstDueDate: udharDueDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
            }
          : undefined,
      sendToShopPrintQueue,
    };

    setSubmitting(true);
    try {
      if (!online) {
        const offNo = await queueOfflineInvoice(payload);
        onOutboxChanged();
        setOfflineBanner(`Saved offline as ${offNo}. Will sync automatically when internet returns.`);
        setCart([]);
        return;
      }

      const res = await apiFetch<{ invoice: { id: string } }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setCart([]);
      setCustName('');
      setCustPhone('');
      setCustAddress('');
      setCashRupees('');
      setUpiRupees('');
      setCardRupees('');
      onInvoiceCreated(res.invoice.id);
    } catch (err) {
      if (err instanceof TypeError && err.message.toLowerCase().includes('fetch')) {
        const offNo = await queueOfflineInvoice(payload);
        onOutboxChanged();
        setOfflineBanner(`Connection lost — saved offline as ${offNo}. Will auto-sync.`);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to create invoice');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const q = stockSearch.trim().toLowerCase();
  const matchedUnits = q
    ? units
        .filter(
          (u) =>
            u.imei1.includes(q) ||
            u.brand.toLowerCase().includes(q) ||
            u.model.toLowerCase().includes(q),
        )
        .slice(0, 5)
    : units.slice(0, 4);
  const matchedAccs = q
    ? accessories.filter((a) => a.name.toLowerCase().includes(q) || a.sku.toLowerCase().includes(q)).slice(0, 5)
    : accessories.slice(0, 4);

  return (
    <form onSubmit={handleCreateBill} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* LEFT PANE: Customer + Stock Picker + Cart + Exchange */}
      <div className="space-y-4 lg:col-span-7">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-950">Create Sale Bill</h2>
            <p className="text-xs text-slate-500">Fast counter billing with IMEI selection, exchange credit &amp; Udhar.</p>
          </div>
          {!online && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
              <WifiOff className="h-3.5 w-3.5" /> Offline Mode
            </span>
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">{error}</div>
        )}
        {offlineBanner && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
            {offlineBanner}
          </div>
        )}

        {/* Customer Box */}
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">1. Customer Details</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              required
              value={custName}
              onChange={(e) => setCustName(e.target.value)}
              placeholder="Customer Name *"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
            <input
              required
              type="tel"
              value={custPhone}
              onChange={(e) => setCustPhone(e.target.value)}
              placeholder="10-Digit Mobile Number *"
              className="rounded-lg border border-slate-300 px-3 py-2 font-mono-num text-sm focus:border-blue-600 focus:outline-none"
            />
            <input
              value={custAddress}
              onChange={(e) => setCustAddress(e.target.value)}
              placeholder="Village / Town / Address"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
            />
            <input
              value={custGstin}
              onChange={(e) => setCustGstin(e.target.value.toUpperCase())}
              placeholder="Buyer GSTIN (Optional, for B2B)"
              className="rounded-lg border border-slate-300 px-3 py-2 font-mono-num text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        {/* Stock Search & Quick Pick */}
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">2. Add Mobiles or Accessories</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScannerMode('CART')}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold"
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Scan Box Barcode / QR
              </button>
              <button
                type="button"
                onClick={() => setShowExchange((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Old Phone Exchange
              </button>
            </div>
          </div>

          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
              placeholder="Search in-stock mobile by IMEI, brand, model, or accessory name..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {matchedUnits.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => addMobileToCart(u)}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <div className="min-w-0 pr-2">
                  <div className="truncate text-xs font-bold text-slate-900">
                    {u.brand} {u.model}
                  </div>
                  <div className="truncate font-mono-num text-[10.5px] text-slate-500">IMEI: {u.imei1}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono-num text-xs font-bold text-slate-950">{formatINR(u.sellingPricePaise)}</div>
                  <span className="text-[10px] font-semibold text-blue-700">+ Add</span>
                </div>
              </button>
            ))}
            {matchedAccs.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => addAccessoryToCart(a)}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <div className="min-w-0 pr-2">
                  <div className="truncate text-xs font-bold text-slate-900">{a.name}</div>
                  <div className="text-[10.5px] text-slate-500">Stock: {a.stockQty}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-mono-num text-xs font-bold text-slate-950">{formatINR(a.sellingPricePaise)}</div>
                  <span className="text-[10px] font-semibold text-blue-700">+ Add</span>
                </div>
              </button>
            ))}
          </div>

          {showExchange && (
            <div className="mt-3 space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
              <div className="text-xs font-bold text-emerald-900">Old Phone Exchange Credit (Auto-adds to Second-Hand Stock)</div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={exBrand}
                  onChange={(e) => setExBrand(e.target.value)}
                  placeholder="Old Brand (e.g. Redmi)"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  value={exModel}
                  onChange={(e) => setExModel(e.target.value)}
                  placeholder="Old Model (e.g. 9A 2/32) *"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-1">
                  <input
                    maxLength={15}
                    value={exImei}
                    onChange={(e) => setExImei(e.target.value.replace(/\D/g, ''))}
                    placeholder="Old IMEI (15 digits, optional)"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setScannerMode('EXCHANGE')}
                    title="Scan old phone IMEI via camera"
                    className="rounded border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100"
                  >
                    <ScanBarcode className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  type="number"
                  min={1}
                  value={exValueRupees}
                  onChange={(e) => setExValueRupees(e.target.value)}
                  placeholder="Exchange Value (₹) *"
                  className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-num text-xs"
                />
              </div>
              <button
                type="button"
                onClick={addExchangeLine}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <Plus className="h-3.5 w-3.5" /> Apply Exchange Deduction
              </button>
            </div>
          )}
        </div>

        {/* Cart Items Table */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-600">
            3. Bill Items ({cart.length})
          </div>
          {cart.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Select a mobile or accessory above to add it to this bill.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {cart.map((item) => (
                <div
                  key={item.key}
                  className={`flex items-center justify-between gap-3 px-4 py-3 ${
                    item.itemKind === 'EXCHANGE_CREDIT' ? 'bg-emerald-50/50' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-900">{item.description}</div>
                    {item.meta?.imei1 && (
                      <div className="font-mono-num text-[10.5px] text-slate-500">IMEI: {item.meta.imei1}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min={1}
                      disabled={item.itemKind === 'MOBILE' || item.itemKind === 'EXCHANGE_CREDIT'}
                      value={item.qty}
                      onChange={(e) =>
                        setCart((prev) =>
                          prev.map((c) => (c.key === item.key ? { ...c, qty: Math.max(1, Number(e.target.value) || 1) } : c)),
                        )
                      }
                      className="w-14 rounded border border-slate-300 px-2 py-1 text-center font-mono-num text-xs disabled:bg-slate-100"
                    />
                    <div
                      className={`min-w-24 text-right font-mono-num text-xs font-bold ${
                        item.itemKind === 'EXCHANGE_CREDIT' ? 'text-emerald-700' : 'text-slate-950'
                      }`}
                    >
                      {item.itemKind === 'EXCHANGE_CREDIT' ? '-' : ''}
                      {formatINR(item.unitRatePaise * item.qty)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => prev.filter((c) => c.key !== item.key))}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANE: Sticky Totals + Split Payment + Per-Bill Custom Toggles */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Bill Summary &amp; Toggles</span>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={isGstInvoice}
                onChange={(e) => setIsGstInvoice(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              Enable GST Tax Invoice
            </label>
          </div>

          {/* Per-Bill Appearance & Print Toggles */}
          <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500">Bill Theme</label>
              <select
                value={billTheme}
                onChange={(e) => {
                  const t = e.target.value as BillTheme;
                  setBillTheme(t);
                  if (t === 'compact-a5') setPaperSize('A5');
                }}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
              >
                <option value="modern-blue">Modern Tech (Color)</option>
                <option value="royal-gold">Royal Black &amp; Gold</option>
                <option value="bw-inksaver">Clean B&amp;W Ink-Saver</option>
                <option value="compact-a5">Compact A5 Half-Page</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500">Paper &amp; Sign</label>
              <div className="flex gap-1">
                <select
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value as PaperSize)}
                  className="w-1/2 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
                >
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                </select>
                <select
                  value={signMode}
                  onChange={(e) => setSignMode(e.target.value as SignMode)}
                  className="w-1/2 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
                >
                  <option value="DIGITAL">Digital Sign</option>
                  <option value="MANUAL">Manual Sign</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500">UPI QR Code</label>
              <select
                value={qrMode}
                onChange={(e) => setQrMode(e.target.value as QrMode)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value="DYNAMIC_BALANCE">Dynamic Balance QR</option>
                <option value="STATIC_SHOP">Static Shop QR</option>
                <option value="HIDDEN">Hide QR</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500">
                {isGstInvoice ? 'GST Mode' : 'Accent Color'}
              </label>
              {isGstInvoice ? (
                <select
                  value={gstMode}
                  onChange={(e) => setGstMode(e.target.value as 'INCLUSIVE' | 'EXCLUSIVE')}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="INCLUSIVE">GST Inclusive</option>
                  <option value="EXCLUSIVE">GST Exclusive</option>
                </select>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={primaryColor}
                    onChange={(e) => setPrimaryColor(e.target.value)}
                    className="h-6 w-8 cursor-pointer rounded border border-slate-300 bg-white"
                  />
                  <span className="font-mono-num text-[11px] text-slate-600">{primaryColor}</span>
                </div>
              )}
            </div>
          </div>

          {/* Totals Breakdown */}
          <div className="space-y-1.5 border-b border-slate-200 pb-3 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Items Sub Total</span>
              <span className="font-mono-num font-semibold">{formatINR(calc.subtotalPaise)}</span>
            </div>
            {calc.exchangeCreditPaise > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Exchange Deduction</span>
                <span className="font-mono-num font-semibold">- {formatINR(calc.exchangeCreditPaise)}</span>
              </div>
            )}
            {isGstInvoice && (
              <div className="flex justify-between text-slate-600">
                <span>GST ({calc.igstTotalPaise > 0 ? 'IGST' : 'CGST + SGST'})</span>
                <span className="font-mono-num">
                  {formatINR(calc.cgstTotalPaise + calc.sgstTotalPaise + calc.igstTotalPaise)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-slate-500">Discount (₹)</span>
              <input
                type="number"
                min={0}
                value={discountRupees}
                onChange={(e) => setDiscountRupees(e.target.value)}
                className="w-24 rounded border border-slate-300 px-2 py-1 text-right font-mono-num text-xs"
              />
            </div>
            <div className="flex items-center justify-between pt-2 text-base font-extrabold text-slate-950">
              <span>Grand Total</span>
              <span className="font-mono-num">{formatINR(calc.grandTotalPaise)}</span>
            </div>
          </div>

          {/* Split Payments + Udhar / EMI */}
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-slate-500">Payment Received Now</span>
              <button
                type="button"
                onClick={() => {
                  setCashRupees(String((calc.grandTotalPaise / 100).toFixed(2)));
                  setUpiRupees('');
                  setCardRupees('');
                }}
                className="text-[11px] font-semibold text-blue-700 hover:underline"
              >
                Full Cash
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500">Cash (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={cashRupees}
                  onChange={(e) => setCashRupees(e.target.value)}
                  placeholder="0"
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-num text-xs"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500">UPI (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={upiRupees}
                  onChange={(e) => setUpiRupees(e.target.value)}
                  placeholder="0"
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-num text-xs"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500">Card (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={cardRupees}
                  onChange={(e) => setCardRupees(e.target.value)}
                  placeholder="0"
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono-num text-xs"
                />
              </div>
            </div>
            {Number(upiRupees) > 0 && (
              <input
                value={upiRef}
                onChange={(e) => setUpiRef(e.target.value)}
                placeholder="Optional UPI Ref / UTR Number"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono-num text-xs"
              />
            )}

            {/* Udhar Balance Indicator */}
            {calc.balanceDuePaise > 0 ? (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                <div className="flex items-center justify-between font-bold text-amber-900">
                  <span>Pending Udhar Balance</span>
                  <span className="font-mono-num text-sm">{formatINR(calc.balanceDuePaise)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-0.5 block text-[10px] font-semibold text-amber-800">Promised Due Date</label>
                    <input
                      type="date"
                      value={udharDueDate}
                      onChange={(e) => setUdharDueDate(e.target.value)}
                      className="w-full rounded border border-amber-300 bg-white px-2 py-1 text-xs"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                      <input
                        type="checkbox"
                        checked={enableEmi}
                        onChange={(e) => setEnableEmi(e.target.checked)}
                        className="h-3.5 w-3.5 rounded"
                      />
                      Split into Shop EMI
                    </label>
                    {enableEmi && (
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={emiMonths}
                        onChange={(e) => setEmiMonths(e.target.value)}
                        className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-0.5 font-mono-num text-xs"
                        placeholder="Months"
                      />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              cart.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                  ✓ Bill settled in full — ₹0.00 balance due
                </div>
              )
            )}

            {/* Remote Print Queue Option */}
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800">
              <span className="inline-flex items-center gap-2">
                <Printer className="h-3.5 w-3.5 text-slate-600" />
                Send directly to Shop PC Print Queue
              </span>
              <input
                type="checkbox"
                checked={sendToShopPrintQueue}
                onChange={(e) => setSendToShopPrintQueue(e.target.checked)}
                className="h-4 w-4 rounded"
              />
            </label>

            <button
              type="submit"
              disabled={submitting || cart.length === 0}
              className="btn-brand flex w-full items-center justify-center gap-2 rounded-lg py-3 text-sm font-bold shadow-sm"
            >
              <Receipt className="h-4 w-4" />
              {submitting ? 'Generating Bill...' : 'Save & Preview Branded Bill'}
            </button>
          </div>
        </div>
      </div>

      {scannerMode && (
        <CameraBarcodeScanner
          title={scannerMode === 'EXCHANGE' ? 'Scan Old Exchange Phone IMEI' : 'Scan Box Barcode / QR to Add to Bill'}
          mode="single"
          relayTarget="BILLING"
          onResult={(scan) => {
            const activeMode = scannerMode;
            setScannerMode(null);
            if (activeMode === 'EXCHANGE') {
              if (scan.imeis[0]) setExImei(scan.imeis[0]);
              else setError('Scanned code did not contain a valid 15-digit IMEI.');
            } else {
              handleScannedItemForCart(scan);
            }
          }}
          onClose={() => setScannerMode(null)}
        />
      )}
    </form>
  );
};
