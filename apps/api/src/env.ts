import crypto from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  TURSO_DATABASE_URL: z.string().default('file:./local-shop.db'),
  TURSO_AUTH_TOKEN: z.string().optional().default(''),
  SESSION_SECRET: z.string().optional().default(''),
  PUBLIC_BILL_SIGNING_SECRET: z.string().optional().default(''),
  MEDIA_SIGNING_SECRET: z.string().optional().default(''),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  PUSHER_APP_ID: z.string().optional().default(''),
  PUSHER_KEY: z.string().optional().default(''),
  PUSHER_SECRET: z.string().optional().default(''),
  PUSHER_CLUSTER: z.string().optional().default('ap2'),
});

export interface AppEnv {
  NODE_ENV: 'development' | 'test' | 'production';
  PORT: number;
  CORS_ORIGINS: string[];
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string;
  SESSION_SECRET: string;
  PUBLIC_BILL_SIGNING_SECRET: string;
  MEDIA_SIGNING_SECRET: string;
  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
  PUSHER_APP_ID: string;
  PUSHER_KEY: string;
  PUSHER_SECRET: string;
  PUSHER_CLUSTER: string;
}

const ephemeralDevSecret = () => crypto.randomBytes(32).toString('hex');

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = EnvSchema.parse(source);
  const isProd = parsed.NODE_ENV === 'production';

  const ensureSecret = (val: string, name: string): string => {
    const clean = val.trim();
    if (isProd) {
      if (clean.length < 32 || clean.includes('change-me')) {
        throw new Error(`SECURITY FATAL: ${name} must be a strong 32+ char secret in production`);
      }
      return clean;
    }
    return clean.length >= 16 ? clean : ephemeralDevSecret();
  };

  return {
    NODE_ENV: parsed.NODE_ENV,
    PORT: parsed.PORT,
    CORS_ORIGINS: parsed.CORS_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    TURSO_DATABASE_URL: parsed.TURSO_DATABASE_URL,
    TURSO_AUTH_TOKEN: parsed.TURSO_AUTH_TOKEN,
    SESSION_SECRET: ensureSecret(parsed.SESSION_SECRET, 'SESSION_SECRET'),
    PUBLIC_BILL_SIGNING_SECRET: ensureSecret(parsed.PUBLIC_BILL_SIGNING_SECRET, 'PUBLIC_BILL_SIGNING_SECRET'),
    MEDIA_SIGNING_SECRET: ensureSecret(parsed.MEDIA_SIGNING_SECRET, 'MEDIA_SIGNING_SECRET'),
    CLOUDINARY_CLOUD_NAME: parsed.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: parsed.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: parsed.CLOUDINARY_API_SECRET,
    PUSHER_APP_ID: parsed.PUSHER_APP_ID,
    PUSHER_KEY: parsed.PUSHER_KEY,
    PUSHER_SECRET: parsed.PUSHER_SECRET,
    PUSHER_CLUSTER: parsed.PUSHER_CLUSTER,
  };
}
