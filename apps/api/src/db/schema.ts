import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull(), // OWNER | STAFF
  maxDiscountPaise: integer('max_discount_paise').notNull().default(30000),
  isActive: integer('is_active').notNull().default(1),
  createdAt: text('created_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent').notNull().default(''),
    ipAddress: text('ip_address').notNull().default(''),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_sessions_user').on(t.userId)],
);

export const shopSettings = sqliteTable('shop_settings', {
  id: integer('id').primaryKey(), // Always 1
  shopName: text('shop_name').notNull(),
  tagline: text('tagline').notNull().default(''),
  proprietorName: text('proprietor_name').notNull(),
  address: text('address').notNull(),
  phone: text('phone').notNull(),
  gstin: text('gstin').notNull().default(''),
  stateCode: text('state_code').notNull().default('09'),
  upiId: text('upi_id').notNull().default(''),
  invoicePrefix: text('invoice_prefix').notNull().default('INV-'),
  nextInvoiceSeq: integer('next_invoice_seq').notNull().default(1),
  defaultGstEnabled: integer('default_gst_enabled').notNull().default(0),
  defaultGstMode: text('default_gst_mode').notNull().default('INCLUSIVE'),
  defaultTheme: text('default_theme').notNull().default('modern-blue'),
  defaultPaperSize: text('default_paper_size').notNull().default('A4'),
  defaultSignMode: text('default_sign_mode').notNull().default('DIGITAL'),
  defaultQrMode: text('default_qr_mode').notNull().default('DYNAMIC_BALANCE'),
  primaryColor: text('primary_color').notNull().default('#1D4ED8'),
  declarationText: text('declaration_text')
    .notNull()
    .default('Goods once sold will not be taken back or exchanged. Brand warranty as per authorized service center terms.'),
  logoMediaKey: text('logo_media_key'),
  signatureMediaKey: text('signature_media_key'),
  updatedAt: text('updated_at').notNull(),
});

export const customers = sqliteTable(
  'customers',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    phone: text('phone').notNull(),
    address: text('address').notNull().default(''),
    gstin: text('gstin').notNull().default(''),
    idProofMediaKey: text('id_proof_media_key'),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_customers_phone').on(t.phone)],
);

export const inventoryUnits = sqliteTable(
  'inventory_units',
  {
    id: text('id').primaryKey(),
    unitType: text('unit_type').notNull().default('NEW'), // NEW | SECONDHAND | EXCHANGE
    brand: text('brand').notNull(),
    model: text('model').notNull(),
    color: text('color').notNull().default(''),
    ramStorage: text('ram_storage').notNull().default(''),
    imei1: text('imei1').notNull().unique(),
    imei2: text('imei2').notNull().default(''),
    serialNo: text('serial_no').notNull().default(''),
    hsnCode: text('hsn_code').notNull().default('8517'),
    supplierName: text('supplier_name').notNull().default(''),
    supplierInvoiceNo: text('supplier_invoice_no').notNull().default(''),
    purchasePricePaise: integer('purchase_price_paise').notNull(),
    sellingPricePaise: integer('selling_price_paise').notNull(),
    warrantyMonths: integer('warranty_months').notNull().default(12),
    conditionNotes: text('condition_notes').notNull().default(''),
    boxPhotoKey: text('box_photo_key'),
    buybackCustomerId: text('buyback_customer_id').references(() => customers.id),
    buybackIdProofKey: text('buyback_id_proof_key'),
    status: text('status').notNull().default('IN_STOCK'), // IN_STOCK | SOLD | RETURNED | DEFECTIVE
    // Phase 2 Future MDM Extensibility Hooks (unused in Phase 1)
    mdmEligible: integer('mdm_eligible').notNull().default(0),
    mdmDeviceId: text('mdm_device_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_units_status').on(t.status)],
);

export const inventoryAccessories = sqliteTable('inventory_accessories', {
  id: text('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  category: text('category').notNull(),
  name: text('name').notNull(),
  hsnCode: text('hsn_code').notNull().default('8504'),
  purchasePricePaise: integer('purchase_price_paise').notNull(),
  sellingPricePaise: integer('selling_price_paise').notNull(),
  gstRatePercent: integer('gst_rate_percent').notNull().default(18),
  stockQty: integer('stock_qty').notNull().default(0),
  lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
  updatedAt: text('updated_at').notNull(),
});

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    invoiceNo: text('invoice_no').notNull().unique(),
    invoiceType: text('invoice_type').notNull().default('SALE'),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    deviceOrigin: text('device_origin').notNull().default('WEB'),
    isGstInvoice: integer('is_gst_invoice').notNull().default(0),
    gstMode: text('gst_mode').notNull().default('INCLUSIVE'),
    placeOfSupply: text('place_of_supply').notNull().default('09'),
    billTheme: text('bill_theme').notNull().default('modern-blue'),
    paperSize: text('paper_size').notNull().default('A4'),
    signMode: text('sign_mode').notNull().default('DIGITAL'),
    qrMode: text('qr_mode').notNull().default('DYNAMIC_BALANCE'),
    primaryColor: text('primary_color').notNull().default('#1D4ED8'),
    subtotalPaise: integer('subtotal_paise').notNull(),
    exchangeCreditPaise: integer('exchange_credit_paise').notNull().default(0),
    discountPaise: integer('discount_paise').notNull().default(0),
    taxableTotalPaise: integer('taxable_total_paise').notNull().default(0),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    igstPaise: integer('igst_paise').notNull().default(0),
    grandTotalPaise: integer('grand_total_paise').notNull(),
    paidTotalPaise: integer('paid_total_paise').notNull().default(0),
    balanceDuePaise: integer('balance_due_paise').notNull().default(0),
    udharDueDate: text('udhar_due_date').notNull().default(''),
    paymentStatus: text('payment_status').notNull(), // PAID | PARTIAL | UNPAID | VOID
    publicShareToken: text('public_share_token').notNull().unique(),
    notes: text('notes').notNull().default(''),
    billedAt: text('billed_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('idx_invoices_customer').on(t.customerId),
    index('idx_invoices_billed_at').on(t.billedAt),
  ],
);

export const invoiceItems = sqliteTable(
  'invoice_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    itemKind: text('item_kind').notNull(),
    inventoryUnitId: text('inventory_unit_id').references(() => inventoryUnits.id),
    accessoryId: text('accessory_id').references(() => inventoryAccessories.id),
    description: text('description').notNull(),
    metaJson: text('meta_json').notNull().default('{}'),
    hsnCode: text('hsn_code').notNull().default(''),
    qty: integer('qty').notNull().default(1),
    unitRatePaise: integer('unit_rate_paise').notNull(),
    costSnapshotPaise: integer('cost_snapshot_paise').notNull().default(0), // Owner-only profit calc
    gstRatePercent: integer('gst_rate_percent').notNull().default(0),
    taxablePaise: integer('taxable_paise').notNull().default(0),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    igstPaise: integer('igst_paise').notNull().default(0),
    lineTotalPaise: integer('line_total_paise').notNull(),
  },
  (t) => [index('idx_invoice_items_inv').on(t.invoiceId)],
);

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id').references(() => invoices.id),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    emiInstallmentId: text('emi_installment_id'),
    method: text('method').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    referenceNo: text('reference_no').notNull().default(''),
    financeProvider: text('finance_provider').notNull().default(''),
    receivedBy: text('received_by')
      .notNull()
      .references(() => users.id),
    paidAt: text('paid_at').notNull(),
    notes: text('notes').notNull().default(''),
  },
  (t) => [index('idx_payments_customer').on(t.customerId), index('idx_payments_invoice').on(t.invoiceId)],
);

export const emiPlans = sqliteTable('emi_plans', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id')
    .notNull()
    .references(() => invoices.id),
  customerId: text('customer_id')
    .notNull()
    .references(() => customers.id),
  inventoryUnitId: text('inventory_unit_id').references(() => inventoryUnits.id),
  principalPaise: integer('principal_paise').notNull(),
  installmentCount: integer('installment_count').notNull(),
  frequency: text('frequency').notNull().default('MONTHLY'),
  status: text('status').notNull().default('ACTIVE'),
  // Phase 2 Future MDM & Legal Compliance Hooks
  mdmEnrolled: integer('mdm_enrolled').notNull().default(0),
  borrowerConsentSignedAt: text('borrower_consent_signed_at'),
  borrowerConsentDocKey: text('borrower_consent_doc_key'),
  lockStage: text('lock_stage').notNull().default('NONE'),
  createdAt: text('created_at').notNull(),
});

export const emiInstallments = sqliteTable(
  'emi_installments',
  {
    id: text('id').primaryKey(),
    emiPlanId: text('emi_plan_id')
      .notNull()
      .references(() => emiPlans.id, { onDelete: 'cascade' }),
    installmentNo: integer('installment_no').notNull(),
    dueDate: text('due_date').notNull(),
    amountDuePaise: integer('amount_due_paise').notNull(),
    amountPaidPaise: integer('amount_paid_paise').notNull().default(0),
    status: text('status').notNull().default('PENDING'),
    paidAt: text('paid_at'),
  },
  (t) => [index('idx_emi_inst_plan').on(t.emiPlanId)],
);

export const repairJobs = sqliteTable(
  'repair_jobs',
  {
    id: text('id').primaryKey(),
    jobNo: text('job_no').notNull().unique(),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id),
    deviceBrand: text('device_brand').notNull(),
    deviceModel: text('device_model').notNull(),
    imeiOrSerial: text('imei_or_serial').notNull().default(''),
    faultDescription: text('fault_description').notNull(),
    checklistJson: text('checklist_json').notNull().default('{}'),
    intakePhotosJson: text('intake_photos_json').notNull().default('[]'),
    estimatedCostPaise: integer('estimated_cost_paise').notNull().default(0),
    advancePaidPaise: integer('advance_paid_paise').notNull().default(0),
    finalInvoiceId: text('final_invoice_id').references(() => invoices.id),
    status: text('status').notNull().default('RECEIVED'),
    promisedDate: text('promised_date').notNull().default(''),
    notes: text('notes').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('idx_repairs_status').on(t.status)],
);

export const printQueue = sqliteTable('print_queue', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id')
    .notNull()
    .references(() => invoices.id),
  requestedBy: text('requested_by')
    .notNull()
    .references(() => users.id),
  paperSize: text('paper_size').notNull().default('A4'),
  copies: integer('copies').notNull().default(1),
  status: text('status').notNull().default('PENDING'), // PENDING | PRINTED | DISMISSED
  createdAt: text('created_at').notNull(),
  printedAt: text('printed_at'),
});

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('idx_audit_created').on(t.createdAt)],
);
