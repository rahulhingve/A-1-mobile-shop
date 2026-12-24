import Dexie, { type Table } from 'dexie';
import type { AccessoryDTO, CustomerSummaryDTO, InvoiceSummaryDTO, MobileUnitDTO, ShopSettingsDTO } from './api';
import { apiFetch } from './api';

export interface OutboxMutation {
  id?: number;
  kind: 'CREATE_INVOICE';
  clientInvoiceNo: string;
  payload: Record<string, unknown>;
  createdAt: string;
  status: 'PENDING' | 'SYNCED' | 'ERROR';
  lastError?: string;
}

interface CacheEntry {
  key: string;
  value: unknown;
  updatedAt: string;
}

class PosOfflineDb extends Dexie {
  cache!: Table<CacheEntry, string>;
  outbox!: Table<OutboxMutation, number>;

  constructor() {
    super('mobile_shop_pos_offline_v1');
    this.version(1).stores({
      cache: 'key',
      outbox: '++id, status, createdAt',
    });
  }
}

export const offlineDb = new PosOfflineDb();

export async function saveOfflineCache<T>(key: string, value: T): Promise<void> {
  try {
    await offlineDb.cache.put({ key, value, updatedAt: new Date().toISOString() });
  } catch {
    // Non-fatal in private browsing
  }
}

export async function loadOfflineCache<T>(key: string): Promise<T | null> {
  try {
    const row = await offlineDb.cache.get(key);
    return row ? (row.value as T) : null;
  } catch {
    return null;
  }
}

export async function queueOfflineInvoice(payload: Record<string, unknown>): Promise<string> {
  const shortSeq = String(Date.now()).slice(-5);
  const clientInvoiceNo = `OFF-${shortSeq}`;
  await offlineDb.outbox.add({
    kind: 'CREATE_INVOICE',
    clientInvoiceNo,
    payload: { ...payload, clientInvoiceNo },
    createdAt: new Date().toISOString(),
    status: 'PENDING',
  });
  return clientInvoiceNo;
}

export async function getPendingOutboxCount(): Promise<number> {
  try {
    return await offlineDb.outbox.where('status').equals('PENDING').count();
  } catch {
    return 0;
  }
}

export async function flushOfflineOutbox(): Promise<{ synced: number; failed: number }> {
  const pending = await offlineDb.outbox.where('status').equals('PENDING').toArray();
  let synced = 0;
  let failed = 0;

  for (const item of pending) {
    if (!item.id) continue;
    try {
      if (item.kind === 'CREATE_INVOICE') {
        await apiFetch('/api/invoices', {
          method: 'POST',
          body: JSON.stringify(item.payload),
        });
      }
      await offlineDb.outbox.update(item.id, { status: 'SYNCED' });
      synced++;
    } catch (err) {
      failed++;
      await offlineDb.outbox.update(item.id, {
        status: 'ERROR',
        lastError: err instanceof Error ? err.message : 'Sync conflict',
      });
    }
  }
  return { synced, failed };
}

export type CachedPosSnapshot = {
  settings: ShopSettingsDTO | null;
  units: MobileUnitDTO[];
  accessories: AccessoryDTO[];
  customers: CustomerSummaryDTO[];
  invoices: InvoiceSummaryDTO[];
};
