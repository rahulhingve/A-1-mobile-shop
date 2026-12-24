import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

export function newId(): string {
  return crypto.randomUUID();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawToken).digest('hex');
}

export function generatePublicBillToken(invoiceId: string, secret: string): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${invoiceId}:${nonce}`).digest('base64url').slice(0, 22);
  return `${nonce}.${sig}`;
}

export function verifyPublicBillTokenFormat(token: string): boolean {
  return /^[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{20,30}$/.test(token);
}

export function signMediaAccess(key: string, expUnixSec: number, scope: 'shop' | 'owner', secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${key}|${expUnixSec}|${scope}`).digest('base64url');
}

export function verifyMediaAccess(
  key: string,
  expUnixSec: number,
  scope: 'shop' | 'owner',
  sig: string,
  secret: string,
): boolean {
  if (!Number.isFinite(expUnixSec) || expUnixSec < Math.floor(Date.now() / 1000)) return false;
  const expected = signMediaAccess(key, expUnixSec, scope, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
