import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema.js';

export type AppDatabase = LibSQLDatabase<typeof schema>;

export interface DatabaseBundle {
  client: Client;
  db: AppDatabase;
}

export function createDatabase(url: string, authToken?: string): DatabaseBundle {
  const client = createClient({
    url,
    authToken: authToken || undefined,
  });
  const db = drizzle(client, { schema });
  return { client, db };
}

const INIT_STATEMENTS: string[] = [
  `PRAGMA foreign_keys = ON;`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('OWNER', 'STAFF')),
    max_discount_paise INTEGER NOT NULL DEFAULT 30000,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);`,
  `CREATE TABLE IF NOT EXISTS shop_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    shop_name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    proprietor_name TEXT NOT NULL,
    address TEXT NOT NULL,
    phone TEXT NOT NULL,
    gstin TEXT NOT NULL DEFAULT '',
    state_code TEXT NOT NULL DEFAULT '09',
    upi_id TEXT NOT NULL DEFAULT '',
    invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
    next_invoice_seq INTEGER NOT NULL DEFAULT 1,
    default_gst_enabled INTEGER NOT NULL DEFAULT 0,
    default_gst_mode TEXT NOT NULL DEFAULT 'INCLUSIVE',
    default_theme TEXT NOT NULL DEFAULT 'modern-blue',
    default_paper_size TEXT NOT NULL DEFAULT 'A4',
    default_sign_mode TEXT NOT NULL DEFAULT 'DIGITAL',
    default_qr_mode TEXT NOT NULL DEFAULT 'DYNAMIC_BALANCE',
    primary_color TEXT NOT NULL DEFAULT '#1D4ED8',
    declaration_text TEXT NOT NULL DEFAULT '',
    logo_media_key TEXT,
    signature_media_key TEXT,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    gstin TEXT NOT NULL DEFAULT '',
    id_proof_media_key TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);`,
  `CREATE TABLE IF NOT EXISTS inventory_units (
    id TEXT PRIMARY KEY,
    unit_type TEXT NOT NULL DEFAULT 'NEW' CHECK (unit_type IN ('NEW', 'SECONDHAND', 'EXCHANGE')),
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '',
    ram_storage TEXT NOT NULL DEFAULT '',
    imei1 TEXT NOT NULL UNIQUE,
    imei2 TEXT NOT NULL DEFAULT '',
    serial_no TEXT NOT NULL DEFAULT '',
    hsn_code TEXT NOT NULL DEFAULT '8517',
    supplier_name TEXT NOT NULL DEFAULT '',
    supplier_invoice_no TEXT NOT NULL DEFAULT '',
    purchase_price_paise INTEGER NOT NULL,
    selling_price_paise INTEGER NOT NULL,
    warranty_months INTEGER NOT NULL DEFAULT 12,
    condition_notes TEXT NOT NULL DEFAULT '',
    box_photo_key TEXT,
    buyback_customer_id TEXT REFERENCES customers(id),
    buyback_id_proof_key TEXT,
    status TEXT NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK', 'SOLD', 'RETURNED', 'DEFECTIVE')),
    mdm_eligible INTEGER NOT NULL DEFAULT 0,
    mdm_device_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_units_status ON inventory_units(status);`,
  `CREATE TABLE IF NOT EXISTS inventory_accessories (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    hsn_code TEXT NOT NULL DEFAULT '8504',
    purchase_price_paise INTEGER NOT NULL,
    selling_price_paise INTEGER NOT NULL,
    gst_rate_percent INTEGER NOT NULL DEFAULT 18,
    stock_qty INTEGER NOT NULL DEFAULT 0,
    low_stock_threshold INTEGER NOT NULL DEFAULT 5,
    updated_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    invoice_no TEXT NOT NULL UNIQUE,
    invoice_type TEXT NOT NULL DEFAULT 'SALE',
    customer_id TEXT NOT NULL REFERENCES customers(id),
    created_by TEXT NOT NULL REFERENCES users(id),
    device_origin TEXT NOT NULL DEFAULT 'WEB',
    is_gst_invoice INTEGER NOT NULL DEFAULT 0,
    gst_mode TEXT NOT NULL DEFAULT 'INCLUSIVE',
    place_of_supply TEXT NOT NULL DEFAULT '09',
    bill_theme TEXT NOT NULL DEFAULT 'modern-blue',
    paper_size TEXT NOT NULL DEFAULT 'A4',
    sign_mode TEXT NOT NULL DEFAULT 'DIGITAL',
    qr_mode TEXT NOT NULL DEFAULT 'DYNAMIC_BALANCE',
    primary_color TEXT NOT NULL DEFAULT '#1D4ED8',
    subtotal_paise INTEGER NOT NULL,
    exchange_credit_paise INTEGER NOT NULL DEFAULT 0,
    discount_paise INTEGER NOT NULL DEFAULT 0,
    taxable_total_paise INTEGER NOT NULL DEFAULT 0,
    cgst_paise INTEGER NOT NULL DEFAULT 0,
    sgst_paise INTEGER NOT NULL DEFAULT 0,
    igst_paise INTEGER NOT NULL DEFAULT 0,
    grand_total_paise INTEGER NOT NULL,
    paid_total_paise INTEGER NOT NULL DEFAULT 0,
    balance_due_paise INTEGER NOT NULL DEFAULT 0,
    udhar_due_date TEXT NOT NULL DEFAULT '',
    payment_status TEXT NOT NULL CHECK (payment_status IN ('PAID', 'PARTIAL', 'UNPAID', 'VOID')),
    public_share_token TEXT NOT NULL UNIQUE,
    notes TEXT NOT NULL DEFAULT '',
    billed_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_billed_at ON invoices(billed_at);`,
  `CREATE TABLE IF NOT EXISTS invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    item_kind TEXT NOT NULL,
    inventory_unit_id TEXT REFERENCES inventory_units(id),
    accessory_id TEXT REFERENCES inventory_accessories(id),
    description TEXT NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}',
    hsn_code TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL DEFAULT 1,
    unit_rate_paise INTEGER NOT NULL,
    cost_snapshot_paise INTEGER NOT NULL DEFAULT 0,
    gst_rate_percent INTEGER NOT NULL DEFAULT 0,
    taxable_paise INTEGER NOT NULL DEFAULT 0,
    cgst_paise INTEGER NOT NULL DEFAULT 0,
    sgst_paise INTEGER NOT NULL DEFAULT 0,
    igst_paise INTEGER NOT NULL DEFAULT 0,
    line_total_paise INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_invoice_items_inv ON invoice_items(invoice_id);`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    invoice_id TEXT REFERENCES invoices(id),
    customer_id TEXT NOT NULL REFERENCES customers(id),
    emi_installment_id TEXT,
    method TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    reference_no TEXT NOT NULL DEFAULT '',
    finance_provider TEXT NOT NULL DEFAULT '',
    received_by TEXT NOT NULL REFERENCES users(id),
    paid_at TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);`,
  `CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);`,
  `CREATE TABLE IF NOT EXISTS emi_plans (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    customer_id TEXT NOT NULL REFERENCES customers(id),
    inventory_unit_id TEXT REFERENCES inventory_units(id),
    principal_paise INTEGER NOT NULL,
    installment_count INTEGER NOT NULL,
    frequency TEXT NOT NULL DEFAULT 'MONTHLY',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    mdm_enrolled INTEGER NOT NULL DEFAULT 0,
    borrower_consent_signed_at TEXT,
    borrower_consent_doc_key TEXT,
    lock_stage TEXT NOT NULL DEFAULT 'NONE',
    created_at TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS emi_installments (
    id TEXT PRIMARY KEY,
    emi_plan_id TEXT NOT NULL REFERENCES emi_plans(id) ON DELETE CASCADE,
    installment_no INTEGER NOT NULL,
    due_date TEXT NOT NULL,
    amount_due_paise INTEGER NOT NULL,
    amount_paid_paise INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING',
    paid_at TEXT
  );`,
  `CREATE INDEX IF NOT EXISTS idx_emi_inst_plan ON emi_installments(emi_plan_id);`,
  `CREATE TABLE IF NOT EXISTS repair_jobs (
    id TEXT PRIMARY KEY,
    job_no TEXT NOT NULL UNIQUE,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    device_brand TEXT NOT NULL,
    device_model TEXT NOT NULL,
    imei_or_serial TEXT NOT NULL DEFAULT '',
    fault_description TEXT NOT NULL,
    checklist_json TEXT NOT NULL DEFAULT '{}',
    intake_photos_json TEXT NOT NULL DEFAULT '[]',
    estimated_cost_paise INTEGER NOT NULL DEFAULT 0,
    advance_paid_paise INTEGER NOT NULL DEFAULT 0,
    final_invoice_id TEXT REFERENCES invoices(id),
    status TEXT NOT NULL DEFAULT 'RECEIVED',
    promised_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_repairs_status ON repair_jobs(status);`,
  `CREATE TABLE IF NOT EXISTS print_queue (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    requested_by TEXT NOT NULL REFERENCES users(id),
    paper_size TEXT NOT NULL DEFAULT 'A4',
    copies INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'PENDING',
    created_at TEXT NOT NULL,
    printed_at TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id),
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);`,
];

export async function initDatabase(client: Client): Promise<void> {
  for (const sql of INIT_STATEMENTS) {
    await client.execute(sql);
  }
}
