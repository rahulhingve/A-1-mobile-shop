import { z } from 'zod';
import { isValidImei, normalizeImei } from './imei.js';

export const RoleSchema = z.enum(['OWNER', 'STAFF']);
export type Role = z.infer<typeof RoleSchema>;

export const BillThemeSchema = z.enum(['modern-blue', 'royal-gold', 'bw-inksaver', 'compact-a5']);
export type BillTheme = z.infer<typeof BillThemeSchema>;

export const PaperSizeSchema = z.enum(['A4', 'A5']);
export type PaperSize = z.infer<typeof PaperSizeSchema>;

export const SignModeSchema = z.enum(['DIGITAL', 'MANUAL']);
export type SignMode = z.infer<typeof SignModeSchema>;

export const QrModeSchema = z.enum(['DYNAMIC_BALANCE', 'STATIC_SHOP', 'HIDDEN']);
export type QrMode = z.infer<typeof QrModeSchema>;

export const HexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Must be a valid 6-digit hex color');

export const IndianPhoneSchema = z
  .string()
  .transform((v) => v.replace(/\D/g, '').slice(-10))
  .refine((v) => /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit Indian mobile number');

export const GstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(
    (v) => v === '' || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v),
    'Invalid 15-character Indian GSTIN format',
  );

export const ImeiSchema = z
  .string()
  .transform(normalizeImei)
  .refine(isValidImei, 'Invalid 15-digit IMEI (Luhn checksum failed)');

export const OptionalImeiSchema = z
  .string()
  .optional()
  .transform((v) => (v ? normalizeImei(v) : ''))
  .refine((v) => v === '' || isValidImei(v), 'Invalid 15-digit IMEI (Luhn checksum failed)');

// --- Auth & Initial Setup ---
export const BootstrapSetupSchema = z.object({
  ownerName: z.string().trim().min(2).max(80),
  ownerPhone: IndianPhoneSchema,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  shopName: z.string().trim().min(2).max(100),
  tagline: z.string().trim().max(100).optional().default(''),
  address: z.string().trim().min(4).max(250),
  shopPhone: IndianPhoneSchema,
  gstin: GstinSchema.optional().default(''),
  stateCode: z.string().regex(/^\d{2}$/).default('09'),
  upiId: z.string().trim().max(80).optional().default(''),
  primaryColor: HexColorSchema.default('#1D4ED8'),
  startingInvoiceSeq: z.number().int().min(1).max(999999).default(1),
});

export const LoginSchema = z.object({
  phone: IndianPhoneSchema,
  password: z.string().min(1).max(128),
});

export const CreateStaffSchema = z.object({
  name: z.string().trim().min(2).max(80),
  phone: IndianPhoneSchema,
  password: z.string().min(8).max(128),
  maxDiscountPaise: z.number().int().min(0).max(100_000_00).default(30_000),
});

export const ShopSettingsUpdateSchema = z.object({
  shopName: z.string().trim().min(2).max(100).optional(),
  tagline: z.string().trim().max(100).optional(),
  proprietorName: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(4).max(250).optional(),
  phone: IndianPhoneSchema.optional(),
  gstin: GstinSchema.optional(),
  stateCode: z.string().regex(/^\d{2}$/).optional(),
  upiId: z.string().trim().max(80).optional(),
  invoicePrefix: z.string().trim().min(1).max(20).optional(),
  nextInvoiceSeq: z.number().int().min(1).max(9999999).optional(),
  defaultGstEnabled: z.boolean().optional(),
  defaultGstMode: z.enum(['INCLUSIVE', 'EXCLUSIVE']).optional(),
  defaultTheme: BillThemeSchema.optional(),
  defaultPaperSize: PaperSizeSchema.optional(),
  defaultSignMode: SignModeSchema.optional(),
  defaultQrMode: QrModeSchema.optional(),
  primaryColor: HexColorSchema.optional(),
  declarationText: z.string().trim().max(600).optional(),
  logoMediaKey: z.string().trim().max(255).nullable().optional(),
  signatureMediaKey: z.string().trim().max(255).nullable().optional(),
});

// --- Inventory ---
export const CreateMobileUnitSchema = z.object({
  unitType: z.enum(['NEW', 'SECONDHAND', 'EXCHANGE']).default('NEW'),
  brand: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(80),
  color: z.string().trim().max(40).optional().default(''),
  ramStorage: z.string().trim().max(40).optional().default(''),
  imei1: ImeiSchema,
  imei2: OptionalImeiSchema,
  serialNo: z.string().trim().max(64).optional().default(''),
  hsnCode: z.string().trim().max(16).optional().default('8517'),
  supplierName: z.string().trim().max(100).optional().default(''),
  supplierInvoiceNo: z.string().trim().max(60).optional().default(''),
  purchasePricePaise: z.number().int().min(0).max(500_000_00),
  sellingPricePaise: z.number().int().min(0).max(500_000_00),
  warrantyMonths: z.number().int().min(0).max(60).default(12),
  conditionNotes: z.string().trim().max(300).optional().default(''),
  boxPhotoKey: z.string().trim().max(255).optional(),
  buybackCustomerName: z.string().trim().max(80).optional(),
  buybackCustomerPhone: z.string().trim().max(20).optional(),
  buybackIdProofKey: z.string().trim().max(255).optional(),
});

export const CreateAccessorySchema = z.object({
  sku: z.string().trim().min(2).max(40),
  category: z.enum(['COVER', 'GLASS', 'CHARGER', 'CABLE', 'AUDIO', 'POWERBANK', 'SPARE_PART', 'OTHER']),
  name: z.string().trim().min(2).max(120),
  hsnCode: z.string().trim().max(16).default('8504'),
  purchasePricePaise: z.number().int().min(0).max(50_000_00),
  sellingPricePaise: z.number().int().min(0).max(50_000_00),
  gstRatePercent: z.number().int().min(0).max(28).default(18),
  stockQty: z.number().int().min(0).max(100_000).default(0),
  lowStockThreshold: z.number().int().min(0).max(1000).default(5),
});

// --- Billing & Payments ---
export const PaymentMethodSchema = z.enum(['CASH', 'UPI', 'CARD', 'FINANCE_3P', 'BANK_TRANSFER']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const PaymentSplitInputSchema = z.object({
  method: PaymentMethodSchema,
  amountPaise: z.number().int().min(1).max(500_000_00),
  referenceNo: z.string().trim().max(80).optional().default(''),
  financeProvider: z.string().trim().max(60).optional().default(''),
});

export const InvoiceLineInputSchema = z.object({
  itemKind: z.enum(['MOBILE', 'ACCESSORY', 'EXCHANGE_CREDIT', 'REPAIR_LABOR', 'CUSTOM']),
  inventoryUnitId: z.string().trim().optional(),
  accessoryId: z.string().trim().optional(),
  description: z.string().trim().min(1).max(200),
  hsnCode: z.string().trim().max(16).optional().default(''),
  qty: z.number().int().min(1).max(999).default(1),
  unitRatePaise: z.number().int().min(0).max(500_000_00),
  gstRatePercent: z.number().int().min(0).max(28).default(18),
  meta: z
    .object({
      brand: z.string().max(80).optional(),
      model: z.string().max(100).optional(),
      color: z.string().max(50).optional(),
      ramStorage: z.string().max(50).optional(),
      imei1: z.string().max(20).optional(),
      imei2: z.string().max(20).optional(),
      serialNo: z.string().max(64).optional(),
      unitType: z.enum(['NEW', 'SECONDHAND', 'EXCHANGE']).optional(),
      category: z.string().max(40).optional(),
      conditionNotes: z.string().max(300).optional(),
      directSale: z.boolean().optional(),
      warrantyMonths: z.number().int().optional(),
      exchangeSellerIdProofKey: z.string().optional(),
    })
    .optional(),
});

export const CustomerInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1).max(120),
  phone: IndianPhoneSchema,
  address: z.string().trim().max(300).optional().default(''),
  gstin: GstinSchema.optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
});

export const CustomerUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: IndianPhoneSchema.optional(),
  address: z.string().trim().max(300).optional(),
  gstin: GstinSchema.optional(),
  notes: z.string().trim().max(500).optional(),
});

export const CreateInvoiceSchema = z.object({
  clientInvoiceNo: z.string().trim().max(40).optional(), // Used for offline-created bills synced later
  invoiceType: z.enum(['SALE', 'REPAIR', 'ESTIMATE']).default('SALE'),
  deviceOrigin: z.string().trim().max(32).default('WEB'),
  customer: z.object({
    id: z.string().optional(),
    name: z.string().trim().min(2).max(100),
    phone: IndianPhoneSchema,
    address: z.string().trim().max(250).optional().default(''),
    gstin: GstinSchema.optional().default(''),
  }),
  items: z.array(InvoiceLineInputSchema).min(1).max(50),
  discountPaise: z.number().int().min(0).max(500_000_00).default(0),
  isGstInvoice: z.boolean().default(false),
  gstMode: z.enum(['INCLUSIVE', 'EXCLUSIVE']).default('INCLUSIVE'),
  placeOfSupply: z.string().regex(/^\d{2}$/).default('09'),
  billTheme: BillThemeSchema.default('modern-blue'),
  paperSize: PaperSizeSchema.default('A4'),
  signMode: SignModeSchema.default('DIGITAL'),
  qrMode: QrModeSchema.default('DYNAMIC_BALANCE'),
  primaryColor: HexColorSchema.optional(),
  payments: z.array(PaymentSplitInputSchema).default([]),
  udharDueDate: z.string().trim().max(20).optional().default(''),
  emiPlan: z
    .object({
      installmentCount: z.number().int().min(1).max(36),
      frequency: z.enum(['WEEKLY', 'BIWEEKLY', 'MONTHLY']).default('MONTHLY'),
      firstDueDate: z.string().trim().min(8).max(20),
    })
    .optional(),
  sendToShopPrintQueue: z.boolean().default(false),
  notes: z.string().trim().max(500).optional().default(''),
});

export const RecordPaymentSchema = z.object({
  invoiceId: z.string().optional(),
  customerId: z.string().min(1),
  emiInstallmentId: z.string().optional(),
  method: PaymentMethodSchema,
  amountPaise: z.number().int().min(1).max(500_000_00),
  referenceNo: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(300).optional().default(''),
});

// --- Mobile Repairs ---
export const RepairStatusSchema = z.enum([
  'RECEIVED',
  'DIAGNOSING',
  'WAITING_PARTS',
  'READY',
  'DELIVERED',
  'CANCELLED',
]);
export type RepairStatus = z.infer<typeof RepairStatusSchema>;

export const CreateRepairJobSchema = z.object({
  customerName: z.string().trim().min(2).max(100),
  customerPhone: IndianPhoneSchema,
  customerAddress: z.string().trim().max(250).optional().default(''),
  deviceBrand: z.string().trim().min(1).max(60),
  deviceModel: z.string().trim().min(1).max(80),
  imeiOrSerial: z.string().trim().max(64).optional().default(''),
  faultDescription: z.string().trim().min(3).max(500),
  checklist: z
    .object({
      simTray: z.boolean().default(false),
      memoryCard: z.boolean().default(false),
      backCover: z.boolean().default(false),
      batteryIncluded: z.boolean().default(true),
    })
    .default({ simTray: false, memoryCard: false, backCover: false, batteryIncluded: true }),
  intakePhotoKeys: z.array(z.string().max(255)).max(5).default([]),
  estimatedCostPaise: z.number().int().min(0).max(200_000_00).default(0),
  advancePaidPaise: z.number().int().min(0).max(200_000_00).default(0),
  promisedDate: z.string().trim().max(20).optional().default(''),
});

export const UpdateRepairStatusSchema = z.object({
  status: RepairStatusSchema,
  estimatedCostPaise: z.number().int().min(0).max(200_000_00).optional(),
  notes: z.string().trim().max(400).optional(),
});

// --- Phone-to-PC Live Scan Relay ---
export const ScanRelayPayloadSchema = z.object({
  imeis: z.array(ImeiSchema).max(2).default([]),
  serialNo: z.string().trim().max(64).nullable().optional().default(null),
  rawCode: z.string().trim().min(1).max(256),
  target: z.enum(['INVENTORY', 'BILLING']).default('BILLING'),
});

// --- WhatsApp 1-Click Share Builder (Phase 1 Free Provider) ---
export function buildWhatsAppUrl(phone10: string, message: string): string {
  const digits = phone10.replace(/\D/g, '').slice(-10);
  if (digits.length < 10) {
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }
  return `https://wa.me/91${digits}?text=${encodeURIComponent(message)}`;
}

export function buildInvoiceWhatsAppMessage(params: {
  shopName: string;
  customerName: string;
  invoiceNo: string;
  grandTotalFormatted: string;
  paidFormatted: string;
  balanceFormatted: string;
  balanceDuePaise: number;
  dueDate?: string;
  publicBillUrl?: string;
}): string {
  const lines = [
    `Namaste ${params.customerName} ji,`,
    `*${params.shopName}* se aapka bill ready hai:`,
    ``,
    `Invoice No: *${params.invoiceNo}*`,
    `Total Amount: *${params.grandTotalFormatted}*`,
    `Paid: ${params.paidFormatted}`,
  ];
  if (params.balanceDuePaise > 0) {
    lines.push(`Pending Udhar: *${params.balanceFormatted}*${params.dueDate ? ` (Due: ${params.dueDate})` : ''}`);
  } else {
    lines.push(`Status: *PAID IN FULL*`);
  }
  if (params.publicBillUrl) {
    lines.push(
      ``,
      `Digital Bill PDF Link:`,
      params.publicBillUrl,
      ``,
      `Note: Please download and save your PDF bill within 30 days (link expires after 30 days).`,
      `नोट: कृपया 30 दिनों के अंदर अपना PDF बिल डाउनलोड करके सेव कर लें (30 दिन बाद यह लिंक एक्सपायर हो जाएगी)।`,
    );
  }
  lines.push(``, `Thank you for shopping with ${params.shopName}!`);
  return lines.join('\n');
}
