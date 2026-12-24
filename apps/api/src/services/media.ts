import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppEnv } from '../env.js';

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
const SAFE_KEY_REGEX = /^(shop|owner)_[0-9a-f-]{36}\.(png|jpg|webp)$/;

export type MediaScope = 'shop' | 'owner';

export interface StoredMedia {
  key: string;
  mimeType: string;
  sizeBytes: number;
}

export interface MediaReadResult {
  buffer: Buffer;
  mimeType: string;
}

export interface IMediaStorage {
  save(buffer: Buffer, scope: MediaScope): Promise<StoredMedia>;
  read(key: string): Promise<MediaReadResult | null>;
}

export function detectImageMagic(buf: Buffer): { ext: 'png' | 'jpg' | 'webp'; mimeType: string } | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: 'png', mimeType: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }
  return null;
}

export function isValidMediaKey(key: string): boolean {
  return SAFE_KEY_REGEX.test(key);
}

export function getMediaScopeFromKey(key: string): MediaScope | null {
  if (!isValidMediaKey(key)) return null;
  return key.startsWith('owner_') ? 'owner' : 'shop';
}

class LocalPrivateMediaStorage implements IMediaStorage {
  constructor(private readonly baseDir: string) {}

  async save(buffer: Buffer, scope: MediaScope): Promise<StoredMedia> {
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      throw new Error('File must be between 1 byte and 2 MB');
    }
    const detected = detectImageMagic(buffer);
    if (!detected) {
      throw new Error('Unsupported file format: only PNG, JPEG, and WebP images are permitted');
    }
    const key = `${scope}_${crypto.randomUUID()}.${detected.ext}`;
    await fs.mkdir(this.baseDir, { recursive: true });
    const fullPath = path.join(this.baseDir, key);
    await fs.writeFile(fullPath, buffer, { mode: 0o600 });
    return { key, mimeType: detected.mimeType, sizeBytes: buffer.length };
  }

  async read(key: string): Promise<MediaReadResult | null> {
    if (!isValidMediaKey(key)) return null;
    const fullPath = path.join(this.baseDir, key);
    try {
      const buffer = await fs.readFile(fullPath);
      const detected = detectImageMagic(buffer);
      if (!detected) return null;
      return { buffer, mimeType: detected.mimeType };
    } catch {
      return null;
    }
  }
}

class CloudinaryMediaStorage implements IMediaStorage {
  constructor(
    private readonly cloudName: string,
    private readonly apiKey: string,
    private readonly apiSecret: string,
  ) {}

  async save(buffer: Buffer, scope: MediaScope): Promise<StoredMedia> {
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      throw new Error('File must be between 1 byte and 2 MB');
    }
    const detected = detectImageMagic(buffer);
    if (!detected) {
      throw new Error('Unsupported file format: only PNG, JPEG, and WebP images are permitted');
    }
    const publicId = `${scope}_${crypto.randomUUID()}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const type = scope === 'owner' ? 'authenticated' : 'upload';
    const folder = 'mobile-shop-pos';

    const paramsToSign = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}&type=${type}${this.apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    const form = new FormData();
    form.set('file', `data:${detected.mimeType};base64,${buffer.toString('base64')}`);
    form.set('api_key', this.apiKey);
    form.set('timestamp', String(timestamp));
    form.set('folder', folder);
    form.set('public_id', publicId);
    form.set('type', type);
    form.set('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${this.cloudName}/image/upload`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      throw new Error('Cloud media upload failed');
    }

    return {
      key: `${publicId}.${detected.ext}`,
      mimeType: detected.mimeType,
      sizeBytes: buffer.length,
    };
  }

  async read(key: string): Promise<MediaReadResult | null> {
    if (!isValidMediaKey(key)) return null;
    const scope = getMediaScopeFromKey(key);
    const type = scope === 'owner' ? 'authenticated' : 'upload';
    const ext = key.split('.').pop() ?? 'png';
    const publicId = `mobile-shop-pos/${key.replace(/\.(png|jpg|webp)$/, '')}`;

    // Generate short-lived Cloudinary signature for authenticated delivery
    const toSign = `${publicId}.${ext}${this.apiSecret}`;
    const hash = crypto.createHash('sha1').update(toSign).digest('base64url').slice(0, 8);
    const url =
      type === 'authenticated'
        ? `https://res.cloudinary.com/${this.cloudName}/image/authenticated/s--${hash}--/${publicId}.${ext}`
        : `https://res.cloudinary.com/${this.cloudName}/image/upload/${publicId}.${ext}`;

    const res = await fetch(url);
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    const buffer = Buffer.from(arr);
    const detected = detectImageMagic(buffer);
    return detected ? { buffer, mimeType: detected.mimeType } : null;
  }
}

export function createMediaStorage(env: AppEnv, localDir = path.resolve(process.cwd(), 'local-uploads')): IMediaStorage {
  if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
    return new CloudinaryMediaStorage(env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET);
  }
  return new LocalPrivateMediaStorage(localDir);
}
