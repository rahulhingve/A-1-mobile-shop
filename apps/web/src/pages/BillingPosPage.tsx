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
import { ArrowLeftRight, Plus, Printer, Receipt, ScanBarcode, Search, Trash2, UserCheck, WifiOff } from 'lucide-react';
import { CameraBarcodeScanner } from '../components/CameraBarcodeScanner';
import { ActionButton, useToast } from '../components/UiPrimitives';
import {
  apiFetch,
  type AccessoryDTO,
  type CustomerSummaryDTO,
  type InvoiceFullDTO,
  type MobileUnitDTO,
  type ShopSettingsDTO,
} from '../lib/api';
import { getMemoryCache, readSwrCache, writeSwrCache } from '../lib/cache';
import { queueOfflineInvoice } from '../lib/offline';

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
  onInvoiceCreated: (invoiceId: string, fullInvoice?: InvoiceFullDTO) => void;
  onOutboxChanged: () => void;
}

const INPUT_SM =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500';
const INPUT_XS =
  'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500';

export const BillingPosPage: React.FC<Props> = ({ settings, online, relayedScan, onInvoiceCreated, onOutboxChanged }) => {
  const toast = useToast();
  const [units, setUnits] = useState<MobileUnitDTO[]>(
    () => (getMemoryCache<MobileUnitDTO[]>('inventory_units') ?? []).filter((u) => u.status === 'IN_STOCK'),
  );
  const [accessories, setAccessories] = useState<AccessoryDTO[]>(
    () => (getMemoryCache<AccessoryDTO[]>('inventory_accessories') ?? []).filter((a) => a.stockQty > 0),
  );
  const [loadingStock, setLoadingStock] = useState(
    () => !getMemoryCache<MobileUnitDTO[]>('inventory_units'),
  );
  const [stockSearch, setStockSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);

  // Saved Customers Directory (0ms instant phone/name auto-fill!)
  const [savedCustomers, setSavedCustomers] = useState<CustomerSummaryDTO[]>(
    () => getMemoryCache<CustomerSummaryDTO[]>('customers_list') ?? [],
  );
  const [matchedCustomer, setMatchedCustomer] = useState<CustomerSummaryDTO | null>(null);
  const [showCustSuggestions, setShowCustSuggestions] = useState(false);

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

  // Per-Bill Customizable Toggles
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
    let active = true;
    async function load() {
      const [cu, ca, cc] = await Promise.all([
        readSwrCache<MobileUnitDTO[]>('inventory_units'),
        readSwrCache<AccessoryDTO[]>('inventory_accessories'),
        readSwrCache<CustomerSummaryDTO[]>('customers_list'),
      ]);
      if (active) {
        if (cu) setUnits(cu.filter((u) => u.status === 'IN_STOCK'));
        if (ca) setAccessories(ca.filter((a) => a.stockQty > 0));
        if (cc) setSavedCustomers(cc);
        if (cu || ca) setLoadingStock(false);
      }
      try {
        const [uRes, aRes, cRes] = await Promise.all([
          apiFetch<{ units: MobileUnitDTO[] }>('/api/inventory/units?status=IN_STOCK'),
          apiFetch<{ accessories: AccessoryDTO[] }>('/api/inventory/accessories'),
          apiFetch<{ customers: CustomerSummaryDTO[] }>('/api/customers').catch(() => null),
        ]);
        if (active) {
          setUnits(uRes.units);
          setAccessories(aRes.accessories.filter((a) => a.stockQty > 0));
          writeSwrCache('inventory_accessories', aRes.accessories);
          if (cRes?.customers) {
            setSavedCustomers(cRes.customers);
            writeSwrCache('customers_list', cRes.customers);
          }
        }
      } catch {
        // Already hydrated from offline cache above
      } finally {
        if (active) setLoadingStock(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  function applySavedCustomer(c: CustomerSummaryDTO) {
    setMatchedCustomer(c);
    setCustName(c.name);
    setCustPhone(c.phone);
    setCustAddress(c.address || '');
    setCustGstin(c.gstin || '');
    setShowCustSuggestions(false);
  }

  function handleCustomerPhoneChange(raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, 10);
    setCustPhone(digits);
    setShowCustSuggestions(digits.length >= 3);

    if (digits.length === 10) {
      const exact = savedCustomers.find((c) => c.phone === digits);
      if (exact) {
        applySavedCustomer(exact);
        return;
      }
      setMatchedCustomer(null);
      // Fast live lookup in case customer was just added from another device
      void apiFetch<{ customer: CustomerSummaryDTO | null }>(`/api/customers/lookup?phone=${digits}`)
        .then((res) => {
          if (res.customer) {
            applySavedCustomer(res.customer);
          }
        })
        .catch(() => {});
    } else if (matchedCustomer && matchedCustomer.phone !== digits) {
      setMatchedCustomer(null);
    }
  }

  const customerSuggestions = useMemo(() => {
    const phoneDigits = custPhone.replace(/\D/g, '');
    const nameQ = custName.trim().toLowerCase();
    if (phoneDigits.length < 3 && nameQ.length < 2) return [];
    return savedCustomers
      .filter((c) => {
        if (phoneDigits.length >= 3 && c.phone.includes(phoneDigits)) return true;
        if (nameQ.length >= 2 && c.name.toLowerCase().includes(nameQ)) return true;
        return false;
      })
      .slice(0, 5);
  }, [savedCustomers, custPhone, custName]);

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
          toast.success(
            `Added ${matchedUnit.brand} ${matchedUnit.model} to bill${sourceNote ? ` via ${sourceNote}` : ''}.`,
          );
          return;
        }
        setError(`Scanned IMEI (${scan.imeis[0]}) is not in available IN_STOCK inventory. Add it to Inventory first.`);
        return;
      }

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
        toast.success(`Added accessory ${matchedAcc.name} to bill.`);
        return;
      }

      setStockSearch(scan.rawCode);
      setError(`No exact stock match for "${scan.rawCode}". Showing search results below.`);
    },
    [units, accessories, toast],
  );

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
    if (submitting) return;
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
        toast.info(`Offline bill ${offNo} queued.`);
        setCart([]);
        return;
      }

      const res = await apiFetch<{ invoice: { id: string; invoiceNo: string }; fullInvoice?: InvoiceFullDTO }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      // Remove sold mobile units immediately from local SWR cache
      const soldUnitIds = new Set(cart.map((c) => c.inventoryUnitId).filter(Boolean));
      if (soldUnitIds.size > 0) {
        setUnits((prev) => prev.filter((u) => !soldUnitIds.has(u.id)));
      }

      setCart([]);
      setCustName('');
      setCustPhone('');
      setCustAddress('');
      setCustGstin('');
      setMatchedCustomer(null);
      setCashRupees('');
      setUpiRupees('');
      setCardRupees('');
      // Refresh local saved customers cache silently so next bill sees this customer immediately!
      void apiFetch<{ customers: CustomerSummaryDTO[] }>('/api/customers')
        .then((cRes) => {
          setSavedCustomers(cRes.customers);
          writeSwrCache('customers_list', cRes.customers);
        })
        .catch(() => {});
      toast.success(`Bill ${res.invoice.invoiceNo} generated!`);
      onInvoiceCreated(res.invoice.id, res.fullInvoice);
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
        .slice(0, 6)
    : units.slice(0, 4);
  const matchedAccs = q
    ? accessories.filter((a) => a.name.toLowerCase().includes(q) || a.sku.toLowerCase().includes(q)).slice(0, 6)
    : accessories.slice(0, 4);

  return (
    <form onSubmit={handleCreateBill} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* LEFT PANE: Customer + Stock Picker + Cart + Exchange */}
      <div className="space-y-4 lg:col-span-7">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">Create Sale Bill</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Fast counter billing with IMEI selection, exchange credit &amp; Udhar.
            </p>
          </div>
          {!online && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              <WifiOff className="h-3.5 w-3.5" /> Offline Mode
            </span>
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/60 dark:text-rose-300">
            {error}
          </div>
        )}
        {offlineBanner && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/60 dark:text-amber-200">
            {offlineBanner}
          </div>
        )}

        {/* Customer Box with Instant Returning-Customer Auto-Fill */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              1. Customer Details (Auto-Saved for Future Bills)
            </div>
            {matchedCustomer && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                <UserCheck className="h-3 w-3" />
                Saved Customer{matchedCustomer.invoiceCount ? ` • ${matchedCustomer.invoiceCount} bill${matchedCustomer.invoiceCount > 1 ? 's' : ''}` : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              required
              type="tel"
              value={custPhone}
              onFocus={() => setShowCustSuggestions(true)}
              onChange={(e) => handleCustomerPhoneChange(e.target.value)}
              placeholder="10-Digit Mobile Number * (auto-fills saved customer)"
              className={`${INPUT_SM} font-mono-num`}
            />
            <input
              required
              value={custName}
              onFocus={() => setShowCustSuggestions(true)}
              onChange={(e) => {
                setCustName(e.target.value);
                setShowCustSuggestions(true);
              }}
              placeholder="Customer Name *"
              className={INPUT_SM}
            />
            <input
              value={custAddress}
              onChange={(e) => setCustAddress(e.target.value)}
              placeholder="Village / Town / Address"
              className={INPUT_SM}
            />
            <input
              value={custGstin}
              onChange={(e) => setCustGstin(e.target.value.toUpperCase())}
              placeholder="Buyer GSTIN (Optional, for B2B)"
              className={`${INPUT_SM} font-mono-num`}
            />
          </div>

          {showCustSuggestions && customerSuggestions.length > 0 && !matchedCustomer && (
            <div
              role="listbox"
              aria-label="Saved customer suggestions"
              className="mt-2.5 divide-y divide-slate-100 overflow-hidden rounded-lg border border-blue-200 bg-blue-50/40 dark:divide-slate-800 dark:border-blue-500/30 dark:bg-slate-900/90"
            >
              {customerSuggestions.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => applySavedCustomer(c)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-blue-100/60 dark:hover:bg-slate-800"
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-slate-900 dark:text-slate-100">{c.name}</div>
                    <div className="truncate font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                      +91 {c.phone}
                      {c.address ? ` • ${c.address}` : ''}
                    </div>
                  </div>
                  {c.totalDuePaise > 0 ? (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 font-mono-num text-[10px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                      Udhar: {formatINR(c.totalDuePaise)}
                    </span>
                  ) : (
                    <span className="shrink-0 text-[10.5px] font-semibold text-blue-700 dark:text-blue-400">
                      Auto-fill
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {matchedCustomer && matchedCustomer.totalDuePaise > 0 && (
            <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/50 dark:text-amber-200">
              Note: {matchedCustomer.name} has an existing pending Udhar balance of{' '}
              <strong className="font-mono-num">{formatINR(matchedCustomer.totalDuePaise)}</strong>
              {matchedCustomer.nextDueDate ? ` (Due ${matchedCustomer.nextDueDate})` : ''}.
            </div>
          )}
        </div>

        {/* Stock Search & Quick Pick */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              2. Add Mobiles or Accessories
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScannerMode('CART')}
                className="btn-brand inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold"
              >
                <ScanBarcode className="h-3.5 w-3.5" />
                Scan Box Barcode / QR
              </button>
              <button
                type="button"
                onClick={() => setShowExchange((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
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
              className={`${INPUT_SM} w-full pl-9`}
            />
          </div>

          {loadingStock && matchedUnits.length === 0 && matchedAccs.length === 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {matchedUnits.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => addMobileToCart(u)}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left transition hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-700/80 dark:bg-slate-900/50 dark:hover:border-blue-500/60 dark:hover:bg-slate-800"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                      {u.brand} {u.model}
                    </div>
                    <div className="truncate font-mono-num text-[10.5px] text-slate-500 dark:text-slate-400">
                      IMEI: {u.imei1}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono-num text-xs font-bold text-slate-950 dark:text-white">
                      {formatINR(u.sellingPricePaise)}
                    </div>
                    <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-400">+ Add</span>
                  </div>
                </button>
              ))}
              {matchedAccs.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => addAccessoryToCart(a)}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left transition hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-700/80 dark:bg-slate-900/50 dark:hover:border-blue-500/60 dark:hover:bg-slate-800"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">{a.name}</div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">Stock: {a.stockQty}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono-num text-xs font-bold text-slate-950 dark:text-white">
                      {formatINR(a.sellingPricePaise)}
                    </div>
                    <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-400">+ Add</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {showExchange && (
            <div className="mt-3 space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-500/30 dark:bg-emerald-950/40">
              <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                Old Phone Exchange Credit (Auto-adds to Second-Hand Stock)
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  value={exBrand}
                  onChange={(e) => setExBrand(e.target.value)}
                  placeholder="Old Brand (e.g. Redmi)"
                  className={INPUT_XS}
                />
                <input
                  value={exModel}
                  onChange={(e) => setExModel(e.target.value)}
                  placeholder="Old Model (e.g. 9A 2/32) *"
                  className={INPUT_XS}
                />
                <div className="flex gap-1">
                  <input
                    maxLength={15}
                    value={exImei}
                    onChange={(e) => setExImei(e.target.value.replace(/\D/g, ''))}
                    placeholder="Old IMEI (15 digits, optional)"
                    className={`${INPUT_XS} w-full font-mono-num`}
                  />
                  <button
                    type="button"
                    onClick={() => setScannerMode('EXCHANGE')}
                    title="Scan old phone IMEI via camera"
                    className="rounded-lg border border-slate-300 bg-white px-2 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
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
                  className={`${INPUT_XS} font-mono-num`}
                />
              </div>
              <button
                type="button"
                onClick={addExchangeLine}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500"
              >
                <Plus className="h-3.5 w-3.5" /> Apply Exchange Deduction
              </button>
            </div>
          )}
        </div>

        {/* Cart Items Table */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
            3. Bill Items ({cart.length})
          </div>
          {cart.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-500">
              Select a mobile or accessory above to add it to this bill.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {cart.map((item) => (
                <div
                  key={item.key}
                  className={`flex items-center justify-between gap-3 px-4 py-3 ${
                    item.itemKind === 'EXCHANGE_CREDIT' ? 'bg-emerald-50/50 dark:bg-emerald-950/30' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">{item.description}</div>
                    {item.meta?.imei1 && (
                      <div className="font-mono-num text-[10.5px] text-slate-500 dark:text-slate-400">
                        IMEI: {item.meta.imei1}
                      </div>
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
                      className="w-14 rounded border border-slate-300 bg-white px-2 py-1 text-center font-mono-num text-xs disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:disabled:bg-slate-800"
                    />
                    <div
                      className={`min-w-24 text-right font-mono-num text-xs font-bold ${
                        item.itemKind === 'EXCHANGE_CREDIT'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-950 dark:text-white'
                      }`}
                    >
                      {item.itemKind === 'EXCHANGE_CREDIT' ? '-' : ''}
                      {formatINR(item.unitRatePaise * item.qty)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => prev.filter((c) => c.key !== item.key))}
                      className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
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
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Bill Summary &amp; Toggles
            </span>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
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
          <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/70">
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                Bill Theme
              </label>
              <select
                value={billTheme}
                onChange={(e) => {
                  const t = e.target.value as BillTheme;
                  setBillTheme(t);
                  if (t === 'compact-a5') setPaperSize('A5');
                }}
                className={`${INPUT_XS} w-full font-medium`}
              >
                <option value="modern-blue">Modern Tech (Color)</option>
                <option value="royal-gold">Royal Black &amp; Gold</option>
                <option value="bw-inksaver">Clean B&amp;W Ink-Saver</option>
                <option value="compact-a5">Compact A5 Half-Page</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                Paper &amp; Sign
              </label>
              <div className="flex gap-1">
                <select
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value as PaperSize)}
                  className={`${INPUT_XS} w-1/2 px-1.5`}
                >
                  <option value="A4">A4</option>
                  <option value="A5">A5</option>
                </select>
                <select
                  value={signMode}
                  onChange={(e) => setSignMode(e.target.value as SignMode)}
                  className={`${INPUT_XS} w-1/2 px-1.5`}
                >
                  <option value="DIGITAL">Digital Sign</option>
                  <option value="MANUAL">Manual Sign</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                UPI QR Code
              </label>
              <select
                value={qrMode}
                onChange={(e) => setQrMode(e.target.value as QrMode)}
                className={`${INPUT_XS} w-full`}
              >
                <option value="DYNAMIC_BALANCE">Dynamic Balance QR</option>
                <option value="STATIC_SHOP">Static Shop QR</option>
                <option value="HIDDEN">Hide QR</option>
              </select>
            </div>
            <div>
              <label className="mb-0.5 block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                {isGstInvoice ? 'GST Mode' : 'Accent Color'}
              </label>
              {isGstInvoice ? (
                <select
                  value={gstMode}
                  onChange={(e) => setGstMode(e.target.value as 'INCLUSIVE' | 'EXCLUSIVE')}
                  className={`${INPUT_XS} w-full`}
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
                    className="h-7 w-8 cursor-pointer rounded border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-800"
                  />
                  <span className="font-mono-num text-[11px] text-slate-600 dark:text-slate-400">{primaryColor}</span>
                </div>
              )}
            </div>
          </div>

          {/* Totals Breakdown */}
          <div className="space-y-1.5 border-b border-slate-200 pb-3 text-xs dark:border-slate-800">
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Items Sub Total</span>
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {formatINR(calc.subtotalPaise)}
              </span>
            </div>
            {calc.exchangeCreditPaise > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>Exchange Deduction</span>
                <span className="font-mono-num font-semibold">- {formatINR(calc.exchangeCreditPaise)}</span>
              </div>
            )}
            {isGstInvoice && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>GST ({calc.igstTotalPaise > 0 ? 'IGST' : 'CGST + SGST'})</span>
                <span className="font-mono-num">
                  {formatINR(calc.cgstTotalPaise + calc.sgstTotalPaise + calc.igstTotalPaise)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-slate-500 dark:text-slate-400">Discount (₹)</span>
              <input
                type="number"
                min={0}
                value={discountRupees}
                onChange={(e) => setDiscountRupees(e.target.value)}
                className={`${INPUT_XS} w-24 text-right font-mono-num`}
              />
            </div>
            <div className="flex items-center justify-between pt-2 text-base font-extrabold text-slate-950 dark:text-white">
              <span>Grand Total</span>
              <span className="font-mono-num">{formatINR(calc.grandTotalPaise)}</span>
            </div>
          </div>

          {/* Split Payments + Udhar / EMI */}
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Payment Received Now
              </span>
              <button
                type="button"
                onClick={() => {
                  setCashRupees(String((calc.grandTotalPaise / 100).toFixed(2)));
                  setUpiRupees('');
                  setCardRupees('');
                }}
                className="text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-400"
              >
                Full Cash
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500 dark:text-slate-400">Cash (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={cashRupees}
                  onChange={(e) => setCashRupees(e.target.value)}
                  placeholder="0"
                  className={`${INPUT_XS} w-full font-mono-num`}
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500 dark:text-slate-400">UPI (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={upiRupees}
                  onChange={(e) => setUpiRupees(e.target.value)}
                  placeholder="0"
                  className={`${INPUT_XS} w-full font-mono-num`}
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10.5px] text-slate-500 dark:text-slate-400">Card (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={cardRupees}
                  onChange={(e) => setCardRupees(e.target.value)}
                  placeholder="0"
                  className={`${INPUT_XS} w-full font-mono-num`}
                />
              </div>
            </div>
            {Number(upiRupees) > 0 && (
              <input
                value={upiRef}
                onChange={(e) => setUpiRef(e.target.value)}
                placeholder="Optional UPI Ref / UTR Number"
                className={`${INPUT_XS} w-full font-mono-num`}
              />
            )}

            {/* Udhar Balance Indicator */}
            {calc.balanceDuePaise > 0 ? (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-950/50">
                <div className="flex items-center justify-between font-bold text-amber-900 dark:text-amber-200">
                  <span>Pending Udhar Balance</span>
                  <span className="font-mono-num text-sm">{formatINR(calc.balanceDuePaise)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-0.5 block text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                      Promised Due Date
                    </label>
                    <input
                      type="date"
                      value={udharDueDate}
                      onChange={(e) => setUdharDueDate(e.target.value)}
                      className={`${INPUT_XS} w-full`}
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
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
                        className={`${INPUT_XS} mt-1 w-full font-mono-num`}
                        placeholder="Months"
                      />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              cart.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300">
                  ✓ Bill settled in full — ₹0.00 balance due
                </div>
              )
            )}

            {/* Remote Print Queue Option */}
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200">
              <span className="inline-flex items-center gap-2">
                <Printer className="h-3.5 w-3.5 text-slate-600 dark:text-slate-400" />
                Send directly to Shop PC Print Queue
              </span>
              <input
                type="checkbox"
                checked={sendToShopPrintQueue}
                onChange={(e) => setSendToShopPrintQueue(e.target.checked)}
                className="h-4 w-4 rounded"
              />
            </label>

            <ActionButton
              type="submit"
              loading={submitting}
              loadingText="Generating Bill..."
              disabled={cart.length === 0}
              icon={<Receipt className="h-4 w-4" />}
              className="w-full py-3 text-sm shadow-sm"
            >
              Save &amp; Preview Branded Bill
            </ActionButton>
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
