import type { BillTheme, PaperSize, QrMode, Role, SignMode } from '@pos/shared';

export function resolveApiBase(
  configuredBase: string | undefined = import.meta.env.VITE_API_BASE_URL as string | undefined,
  loc: { protocol?: string; hostname?: string } | undefined = typeof window !== 'undefined' ? window.location : undefined,
): string {
  const configured = configuredBase?.trim().replace(/\/$/, '') || '';
  const isHostedHttpsWeb =
    loc?.protocol === 'https:' &&
    Boolean(loc.hostname) &&
    !/^(localhost|127\.0\.0\.1|tauri\.localhost)$/i.test(loc.hostname ?? '');

  // On any live HTTPS domain (e.g. Cloudflare Workers / custom domain), NEVER let a local dev
  // `http://localhost:8787` env var hijack same-origin `/api/*` requests!
  if (isHostedHttpsWeb && (!configured || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured))) {
    return '';
  }
  return configured;
}

const API_BASE = resolveApiBase();
const TOKEN_KEY = 'pos_auth_token_v1';

// Global in-flight network request tracker powers the slim TopProgressBar automatically
let activeRequests = 0;
const networkListeners = new Set<(activeCount: number) => void>();

function notifyNetworkListeners() {
  for (const listener of networkListeners) {
    listener(activeRequests);
  }
}

export function subscribeNetworkActivity(listener: (activeCount: number) => void): () => void {
  networkListeners.add(listener);
  listener(activeRequests);
  return () => {
    networkListeners.delete(listener);
  };
}

export function getAuthToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (!token) {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } else {
      localStorage.setItem(TOKEN_KEY, token);
    }
  } catch {
    // Ignore storage quota issues in restricted environments
  }
}

export function resolveMediaUrl(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null;
  if (relativePath.startsWith('http://') || relativePath.startsWith('https://') || relativePath.startsWith('data:')) {
    return relativePath;
  }
  return `${API_BASE}${relativePath}`;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  activeRequests += 1;
  notifyNetworkListeners();
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(res.status, (data as { error?: string }).error || `Request failed (${res.status})`, data);
    }
    return data as T;
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    notifyNetworkListeners();
  }
}

export interface DashboardStatsDTO {
  todaySalesPaise: number;
  todayInvoicesCount: number;
  todayCashPaise: number;
  todayUpiPaise: number;
  totalUdharOutstandingPaise: number;
  inStockMobiles: number;
  lowStockAccessories: number;
  openRepairs: number;
  pendingRemotePrints: number;
  ownerMetrics?: {
    totalNetProfitPaise: number;
    stockCostValuationPaise: number;
  };
}

export interface BootstrapResponseDTO {
  initialized: boolean;
  user: SessionUser | null;
  settings: ShopSettingsDTO | null;
  dashboard: DashboardStatsDTO | null;
}

export interface SessionUser {
  id: string;
  name: string;
  phone: string;
  role: Role;
  maxDiscountPaise: number;
}

export interface ShopSettingsDTO {
  shopName: string;
  tagline: string;
  proprietorName: string;
  address: string;
  phone: string;
  gstin: string;
  stateCode: string;
  upiId: string;
  invoicePrefix: string;
  nextInvoiceSeq: number;
  defaultGstEnabled: boolean;
  defaultGstMode: 'INCLUSIVE' | 'EXCLUSIVE';
  defaultTheme: BillTheme;
  defaultPaperSize: PaperSize;
  defaultSignMode: SignMode;
  defaultQrMode: QrMode;
  primaryColor: string;
  declarationText: string;
  logoMediaKey: string | null;
  signatureMediaKey: string | null;
  logoUrl: string | null;
  signatureUrl: string | null;
}

export interface MobileUnitDTO {
  id: string;
  unitType: 'NEW' | 'SECONDHAND' | 'EXCHANGE';
  brand: string;
  model: string;
  color: string;
  ramStorage: string;
  imei1: string;
  imei2: string;
  serialNo: string;
  hsnCode: string;
  supplierName?: string;
  supplierInvoiceNo?: string;
  purchasePricePaise?: number;
  sellingPricePaise: number;
  warrantyMonths: number;
  conditionNotes: string;
  status: 'IN_STOCK' | 'SOLD' | 'RETURNED' | 'DEFECTIVE';
  createdAt: string;
}

export interface AccessoryDTO {
  id: string;
  sku: string;
  category: string;
  name: string;
  hsnCode: string;
  purchasePricePaise?: number;
  sellingPricePaise: number;
  gstRatePercent: number;
  stockQty: number;
  lowStockThreshold: number;
}

export interface SoldInventoryItemDTO {
  id: string;
  invoiceId: string;
  invoiceNo: string;
  billedAt: string;
  paymentStatus: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  itemKind: string;
  saleCategory: 'NEW_MOBILE' | 'USED_MOBILE' | 'ACCESSORY' | 'SERVICE';
  description: string;
  brand: string;
  model: string;
  color: string;
  ramStorage: string;
  imei1: string;
  imei2: string;
  serialNo: string;
  qty: number;
  unitRatePaise: number;
  lineTotalPaise: number;
  directSale: boolean;
  costSnapshotPaise?: number;
}

export interface CustomerSummaryDTO {
  id: string;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  notes?: string;
  invoiceCount?: number;
  totalBilledPaise: number;
  totalDuePaise: number;
  nextDueDate: string;
}

export interface InvoiceSummaryDTO {
  id: string;
  invoiceNo: string;
  invoiceType: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  isGstInvoice: boolean;
  billTheme: BillTheme;
  paperSize: PaperSize;
  grandTotalPaise: number;
  paidTotalPaise: number;
  balanceDuePaise: number;
  udharDueDate: string;
  paymentStatus: 'PAID' | 'PARTIAL' | 'UNPAID' | 'VOID';
  publicShareToken: string;
  billedAt: string;
}

export interface InvoiceFullDTO {
  invoice: {
    id?: string;
    invoiceNo: string;
    invoiceType: string;
    billedAt: string;
    isGstInvoice: boolean;
    gstMode: 'INCLUSIVE' | 'EXCLUSIVE';
    placeOfSupply: string;
    billTheme: BillTheme;
    paperSize: PaperSize;
    signMode: SignMode;
    qrMode: QrMode;
    primaryColor: string;
    subtotalPaise: number;
    exchangeCreditPaise: number;
    discountPaise: number;
    taxableTotalPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    grandTotalPaise: number;
    paidTotalPaise: number;
    balanceDuePaise: number;
    udharDueDate: string;
    paymentStatus: string;
    publicShareToken?: string;
  };
  customer: { name: string; phone: string; address: string; gstin: string } | null;
  billedBy?: { name: string; role: string } | null;
  items: Array<{
    itemKind: string;
    description: string;
    hsnCode: string;
    qty: number;
    unitRatePaise: number;
    gstRatePercent: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    lineTotalPaise: number;
    meta?: {
      brand?: string;
      model?: string;
      color?: string;
      ramStorage?: string;
      imei1?: string;
      imei2?: string;
      warrantyMonths?: number;
    };
  }>;
  payments: Array<{ method: string; amountPaise: number; referenceNo?: string; paidAt?: string }>;
  shop: {
    shopName: string;
    tagline: string;
    proprietorName: string;
    address: string;
    phone: string;
    gstin: string;
    stateCode: string;
    upiId: string;
    declarationText: string;
    logoUrl: string | null;
    signatureUrl: string | null;
  } | null;
}

export interface RepairJobDTO {
  id: string;
  jobNo: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deviceBrand: string;
  deviceModel: string;
  imeiOrSerial: string;
  faultDescription: string;
  estimatedCostPaise: number;
  advancePaidPaise: number;
  status: 'RECEIVED' | 'DIAGNOSING' | 'WAITING_PARTS' | 'READY' | 'DELIVERED' | 'CANCELLED';
  promisedDate: string;
  createdAt: string;
}

export interface PrintQueueJobDTO {
  id: string;
  invoiceId: string;
  invoiceNo: string;
  customerName: string;
  grandTotalPaise: number;
  paperSize: PaperSize;
  status: 'PENDING' | 'PRINTED' | 'DISMISSED';
  requestedByName: string;
  createdAt: string;
}

/**
 * Compresses an uploaded image file client-side to WebP (<120KB) before sending to API.
 */
export async function compressImageToBase64(file: File, maxDim = 1200, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas not supported'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const isPng = file.type === 'image/png';
      const outMime = isPng ? 'image/png' : 'image/webp';
      resolve(canvas.toDataURL(outMime, quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}
