import type { Role } from '@pos/shared';

export interface AuthUser {
  id: string;
  name: string;
  phone: string;
  role: Role;
  maxDiscountPaise: number;
}

/**
 * Strips owner-only financial/supplier/PII fields from mobile inventory units for STAFF role.
 * Enforced strictly at API response serialization layer.
 */
export function sanitizeInventoryUnitForRole<T extends Record<string, unknown>>(
  unit: T,
  role: Role,
): Record<string, unknown> {
  if (role === 'OWNER') return { ...unit };
  const copy: Record<string, unknown> = { ...unit };
  delete copy.purchasePricePaise;
  delete copy.supplierName;
  delete copy.supplierInvoiceNo;
  delete copy.buybackIdProofKey;
  return copy;
}

/**
 * Strips owner-only purchase cost from accessories for STAFF role.
 */
export function sanitizeAccessoryForRole<T extends Record<string, unknown>>(
  acc: T,
  role: Role,
): Record<string, unknown> {
  if (role === 'OWNER') return { ...acc };
  const copy: Record<string, unknown> = { ...acc };
  delete copy.purchasePricePaise;
  return copy;
}

/**
 * Strips cost snapshots from invoice line items for STAFF role.
 */
export function sanitizeInvoiceItemForRole<T extends Record<string, unknown>>(
  item: T,
  role: Role,
): Record<string, unknown> {
  if (role === 'OWNER') return { ...item };
  const copy: Record<string, unknown> = { ...item };
  delete copy.costSnapshotPaise;
  return copy;
}
