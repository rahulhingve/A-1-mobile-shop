import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Client } from '@libsql/client';
import {
  BootstrapSetupSchema,
  LoginSchema,
  CreateStaffSchema,
  ShopSettingsUpdateSchema,
  CreateMobileUnitSchema,
  CreateAccessorySchema,
  CreateInvoiceSchema,
  CustomerInputSchema,
  CustomerUpdateSchema,
  RecordPaymentSchema,
  CreateRepairJobSchema,
  UpdateRepairStatusSchema,
  ScanRelayPayloadSchema,
  calculateBill,
  parseReleasesAtomFeed,
  selectLatestReleaseForChannel,
  type AppReleaseInfo,
  type GitHubReleaseRaw,
  type Role,
  type UpdateChannel,
} from '@pos/shared';
import type { AppEnv } from './env.js';
import type { AppDatabase } from './db/client.js';
import * as schema from './db/schema.js';
import {
  newId,
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
  generatePublicBillToken,
  verifyPublicBillTokenFormat,
  signMediaAccess,
  verifyMediaAccess,
} from './security/crypto.js';
import { SlidingWindowRateLimiter } from './security/rateLimit.js';
import {
  type AuthUser,
  sanitizeInventoryUnitForRole,
  sanitizeAccessoryForRole,
  sanitizeInvoiceItemForRole,
} from './security/sanitizers.js';
import { type IMediaStorage, getMediaScopeFromKey } from './services/media.js';
import type { IRealtimePublisher } from './services/realtime.js';

const SESSION_COOKIE = 'pos_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

export interface AppDeps {
  env: AppEnv;
  db: AppDatabase;
  client: Client;
  media: IMediaStorage;
  realtime: IRealtimePublisher;
  loginLimiter?: SlidingWindowRateLimiter;
  waitUntil?: (work: Promise<unknown>) => void;
  fetchReleases?: () => Promise<GitHubReleaseRaw[]>;
}

type AppVariables = {
  user: AuthUser;
  sessionId: string;
};

function addMonthsOrDays(isoDate: string, count: number, freq: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY'): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  if (freq === 'WEEKLY') d.setDate(d.getDate() + count * 7);
  else if (freq === 'BIWEEKLY') d.setDate(d.getDate() + count * 14);
  else d.setMonth(d.getMonth() + count);
  return d.toISOString().slice(0, 10);
}

export function createApp(deps: AppDeps): Hono<{ Variables: AppVariables }> {
  const { env, db, client, media, realtime } = deps;
  const loginLimiter = deps.loginLimiter ?? new SlidingWindowRateLimiter(10, 15 * 60 * 1000);
  const app = new Hono<{ Variables: AppVariables }>();

  // Short-TTL in-isolate session cache (30s) & one-way initialized flag to eliminate redundant Turso RTTs.
  // Explicitly invalidated on logout, staff deactivation, or discount-cap updates.
  const SESSION_CACHE_TTL_MS = 30_000;
  const sessionCache = new Map<
    string,
    { user: AuthUser; sessionId: string; expiresAtMs: number; cachedAtMs: number }
  >();
  let shopInitializedCache = false;

  // 5-minute in-isolate cache for GitHub Releases update metadata (avoids rate limits!)
  const UPDATE_CACHE_TTL_MS = 5 * 60 * 1000;
  let releasesCache: { fetchedAtMs: number; raw: GitHubReleaseRaw[] } | null = null;

  async function fetchGitHubReleases(): Promise<GitHubReleaseRaw[]> {
    if (deps.fetchReleases) return deps.fetchReleases();
    const nowMs = Date.now();
    if (releasesCache && nowMs - releasesCache.fetchedAtMs < UPDATE_CACHE_TTL_MS) {
      return releasesCache.raw;
    }

    // 1. Try GitHub REST API first (includes exact asset byte sizes & release notes)
    try {
      const res = await fetch('https://api.github.com/repos/rahulhingve/A-1-mobile-shop/releases?per_page=15', {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'MobileShopPOS-UpdateProxy/1.0',
        },
      });
      if (res.ok) {
        const raw = (await res.json()) as GitHubReleaseRaw[];
        if (Array.isArray(raw) && raw.length > 0) {
          releasesCache = { fetchedAtMs: nowMs, raw };
          return raw;
        }
      }
    } catch {
      // Fall through to rate-limit-free GitHub Atom feed
    }

    // 2. Fallback: Public GitHub Releases Atom feed (Fastly CDN — ZERO 60/hr IP rate limit!)
    const atomRes = await fetch('https://github.com/rahulhingve/A-1-mobile-shop/releases.atom', {
      headers: { 'User-Agent': 'MobileShopPOS-UpdateProxy/1.0' },
    });
    if (!atomRes.ok) {
      if (releasesCache) return releasesCache.raw;
      throw new Error(`GitHub Releases feed returned ${atomRes.status}`);
    }
    const xml = await atomRes.text();
    const parsed = parseReleasesAtomFeed(xml).slice(0, 6);

    // Verify top candidates have uploaded installer assets so in-progress CI builds are never advertised early
    const verified: GitHubReleaseRaw[] = [];
    for (const rel of parsed) {
      const checkedAssets = await Promise.all(
        (rel.assets ?? []).map(async (asset) => {
          if (!asset.browser_download_url) return null;
          try {
            const head = await fetch(asset.browser_download_url, { method: 'HEAD', redirect: 'manual' });
            if (head.status === 200 || head.status === 301 || head.status === 302) {
              return asset;
            }
          } catch {
            // Asset not uploaded yet
          }
          return null;
        }),
      );
      const liveAssets = checkedAssets.filter((a): a is NonNullable<typeof a> => a !== null);
      if (liveAssets.length > 0) {
        verified.push({ ...rel, assets: liveAssets });
        // Stop probing once we have confirmed latest prerelease & stable candidates
        if (verified.length >= 2) break;
      }
    }

    releasesCache = { fetchedAtMs: nowMs, raw: verified };
    return verified;
  }

  function runInBackground(c: Context, work: Promise<unknown>): Promise<void> {
    const safeWork = work.catch((err) => {
      console.error('Background task failed:', err);
    });
    try {
      const execCtx = c.executionCtx;
      if (execCtx && typeof execCtx.waitUntil === 'function') {
        execCtx.waitUntil(safeWork);
        return Promise.resolve();
      }
    } catch {
      // Non-Worker runtime (Node / Vitest) throws when reading executionCtx
    }
    if (deps.waitUntil) {
      deps.waitUntil(safeWork);
      return Promise.resolve();
    }
    return safeWork.then(() => undefined);
  }

  function evictSessionCacheByUserId(userId: string) {
    for (const [k, v] of sessionCache.entries()) {
      if (v.user.id === userId) sessionCache.delete(k);
    }
  }

  const allowedOrigins = new Set([
    ...env.CORS_ORIGINS,
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
  ]);

  // 1. Strict Security Headers on every response
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    if (env.NODE_ENV === 'production') {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  });

  // 2. Strict CORS Allowlist
  app.use(
    '/api/*',
    cors({
      origin: (origin) => (origin && allowedOrigins.has(origin) ? origin : ''),
      credentials: true,
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
    }),
  );

  // Helpers
  async function writeAudit(
    userId: string | null,
    action: string,
    entityType: string,
    entityId: string,
    payload: Record<string, unknown> = {},
  ) {
    await db.insert(schema.auditLogs).values({
      id: newId(),
      userId,
      action,
      entityType,
      entityId,
      payloadJson: JSON.stringify(payload),
      createdAt: new Date().toISOString(),
    });
  }

  function buildSignedMediaUrl(key: string | null | undefined, role: Role | 'PUBLIC'): string | null {
    if (!key) return null;
    const scope = getMediaScopeFromKey(key);
    if (!scope) return null;
    if (scope === 'owner' && role !== 'OWNER') return null;
    const exp = Math.floor(Date.now() / 1000) + 300; // 5-min short-lived signed URL
    const sig = signMediaAccess(key, exp, scope, env.MEDIA_SIGNING_SECRET);
    return `/api/media/file/${encodeURIComponent(key)}?exp=${exp}&scope=${scope}&sig=${sig}`;
  }

  function formatShopSettingsDTO(s: typeof schema.shopSettings.$inferSelect, role: Role) {
    return {
      ...s,
      defaultGstEnabled: Boolean(s.defaultGstEnabled),
      logoUrl: buildSignedMediaUrl(s.logoMediaKey, role),
      signatureUrl: buildSignedMediaUrl(s.signatureMediaKey, 'OWNER'),
    };
  }

  async function computeDashboardStats(role: Role): Promise<Record<string, unknown>> {
    const todayPattern = `${new Date().toISOString().slice(0, 10)}%`;
    const queries: Array<{ sql: string; args: (string | number)[] }> = [
      {
        sql: `SELECT COUNT(*) AS today_cnt, COALESCE(SUM(grand_total_paise), 0) AS today_sales
              FROM invoices WHERE payment_status != 'VOID' AND billed_at LIKE ?`,
        args: [todayPattern],
      },
      {
        sql: `SELECT COALESCE(SUM(balance_due_paise), 0) AS total_udhar, COALESCE(SUM(discount_paise), 0) AS total_discounts
              FROM invoices WHERE payment_status != 'VOID'`,
        args: [],
      },
      {
        sql: `SELECT COALESCE(SUM(CASE WHEN p.method = 'CASH' THEN p.amount_paise ELSE 0 END), 0) AS today_cash,
                     COALESCE(SUM(CASE WHEN p.method = 'UPI' THEN p.amount_paise ELSE 0 END), 0) AS today_upi
              FROM payments p
              LEFT JOIN invoices i ON i.id = p.invoice_id
              WHERE p.paid_at LIKE ? AND (i.id IS NULL OR i.payment_status != 'VOID')`,
        args: [todayPattern],
      },
      {
        sql: `SELECT COUNT(*) AS in_stock_mobiles, COALESCE(SUM(purchase_price_paise), 0) AS mobile_cost
              FROM inventory_units WHERE status = 'IN_STOCK'`,
        args: [],
      },
      {
        sql: `SELECT COALESCE(SUM(CASE WHEN stock_qty <= low_stock_threshold THEN 1 ELSE 0 END), 0) AS low_acc,
                     COALESCE(SUM(purchase_price_paise * stock_qty), 0) AS acc_cost
              FROM inventory_accessories`,
        args: [],
      },
      {
        sql: `SELECT COUNT(*) AS open_repairs FROM repair_jobs WHERE status NOT IN ('DELIVERED', 'CANCELLED')`,
        args: [],
      },
      {
        sql: `SELECT COUNT(*) AS pending_prints FROM print_queue WHERE status = 'PENDING'`,
        args: [],
      },
    ];

    if (role === 'OWNER') {
      queries.push({
        sql: `SELECT COALESCE(SUM(ii.line_total_paise), 0) AS total_rev,
                     COALESCE(SUM(ii.cost_snapshot_paise), 0) AS total_cost
              FROM invoice_items ii
              INNER JOIN invoices i ON i.id = ii.invoice_id
              WHERE i.payment_status != 'VOID' AND ii.item_kind != 'EXCHANGE_CREDIT'`,
        args: [],
      });
    }

    // Single Turso HTTP round-trip for ALL dashboard KPIs!
    const results = await client.batch(queries, 'read');
    const r0 = results[0]?.rows[0];
    const r1 = results[1]?.rows[0];
    const r2 = results[2]?.rows[0];
    const r3 = results[3]?.rows[0];
    const r4 = results[4]?.rows[0];
    const r5 = results[5]?.rows[0];
    const r6 = results[6]?.rows[0];

    const baseStats: Record<string, unknown> = {
      todaySalesPaise: Number(r0?.today_sales ?? 0),
      todayInvoicesCount: Number(r0?.today_cnt ?? 0),
      todayCashPaise: Number(r2?.today_cash ?? 0),
      todayUpiPaise: Number(r2?.today_upi ?? 0),
      totalUdharOutstandingPaise: Number(r1?.total_udhar ?? 0),
      inStockMobiles: Number(r3?.in_stock_mobiles ?? 0),
      lowStockAccessories: Number(r4?.low_acc ?? 0),
      openRepairs: Number(r5?.open_repairs ?? 0),
      pendingRemotePrints: Number(r6?.pending_prints ?? 0),
    };

    // STRICT RBAC: Net Profit & Stock Cost Valuation ONLY computed & returned for OWNER!
    if (role === 'OWNER') {
      const r7 = results[7]?.rows[0];
      const totalRevenue = Number(r7?.total_rev ?? 0);
      const totalCost = Number(r7?.total_cost ?? 0);
      const totalDiscounts = Number(r1?.total_discounts ?? 0);
      const stockValuationPaise = Number(r3?.mobile_cost ?? 0) + Number(r4?.acc_cost ?? 0);
      baseStats.ownerMetrics = {
        totalNetProfitPaise: totalRevenue - totalCost - totalDiscounts,
        stockCostValuationPaise: stockValuationPaise,
      };
    }

    return baseStats;
  }

  async function resolveAuth(c: Context): Promise<{ user: AuthUser; sessionId: string; tokenHash: string } | null> {
    const authHdr = c.req.header('Authorization');
    const bearer = authHdr?.startsWith('Bearer ') ? authHdr.slice(7).trim() : undefined;
    const cookieToken = getCookie(c, SESSION_COOKIE);
    const rawToken = bearer || cookieToken;
    if (!rawToken) return null;

    const tokenHash = hashSessionToken(rawToken, env.SESSION_SECRET);
    const nowMs = Date.now();
    const cached = sessionCache.get(tokenHash);
    if (cached && nowMs - cached.cachedAtMs < SESSION_CACHE_TTL_MS && cached.expiresAtMs > nowMs) {
      return { sessionId: cached.sessionId, user: cached.user, tokenHash };
    }

    const rows = await db
      .select({
        sessionId: schema.sessions.id,
        expiresAt: schema.sessions.expiresAt,
        userId: schema.users.id,
        name: schema.users.name,
        phone: schema.users.phone,
        role: schema.users.role,
        maxDiscountPaise: schema.users.maxDiscountPaise,
        isActive: schema.users.isActive,
      })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
      .where(eq(schema.sessions.tokenHash, tokenHash))
      .limit(1);

    const row = rows[0];
    if (!row || !row.isActive) {
      sessionCache.delete(tokenHash);
      return null;
    }
    const expiresAtMs = new Date(row.expiresAt).getTime();
    if (expiresAtMs <= nowMs) {
      sessionCache.delete(tokenHash);
      await db.delete(schema.sessions).where(eq(schema.sessions.id, row.sessionId));
      return null;
    }
    const authUser: AuthUser = {
      id: row.userId,
      name: row.name,
      phone: row.phone,
      role: row.role as Role,
      maxDiscountPaise: row.maxDiscountPaise,
    };
    sessionCache.set(tokenHash, {
      sessionId: row.sessionId,
      user: authUser,
      expiresAtMs,
      cachedAtMs: nowMs,
    });
    return { sessionId: row.sessionId, user: authUser, tokenHash };
  }

  async function requireAuth(c: Context<{ Variables: AppVariables }>, next: () => Promise<void>) {
    const resolved = await resolveAuth(c);
    if (!resolved) {
      return c.json({ error: 'Unauthorized: authentication required' }, 401);
    }
    c.set('user', resolved.user);
    c.set('sessionId', resolved.sessionId);
    await next();
  }

  async function requireOwner(c: Context<{ Variables: AppVariables }>, next: () => Promise<void>) {
    const user = c.get('user');
    if (user.role !== 'OWNER') {
      return c.json({ error: 'Forbidden: owner privileges required' }, 403);
    }
    await next();
  }

  // =========================================================================
  // HEALTH & FIRST-RUN SETUP (ZERO HARDCODED SHOP DATA)
  // =========================================================================
  app.get('/api/health', (c) => c.json({ ok: true, version: '1.0.1' }));

  // Auto-Update Manifest Proxy (Stable vs Development RC channels — cached 5 min, zero secrets!)
  app.get('/api/app-updates/latest', async (c) => {
    const rawChannel = (c.req.query('channel') ?? 'stable').toLowerCase();
    const channel: UpdateChannel = rawChannel === 'development' ? 'development' : 'stable';
    try {
      const releases = await fetchGitHubReleases();
      const latest: AppReleaseInfo | null = selectLatestReleaseForChannel(releases, channel);
      return c.json({
        channel,
        hasRelease: Boolean(latest),
        latest,
      });
    } catch {
      return c.json({ channel, hasRelease: false, latest: null, unavailable: true }, 200);
    }
  });

  app.get('/api/setup/status', async (c) => {
    if (shopInitializedCache) {
      return c.json({ initialized: true });
    }
    const owners = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.role, 'OWNER'))
      .limit(1);
    const initialized = owners.length > 0;
    if (initialized) shopInitializedCache = true;
    return c.json({ initialized });
  });

  // Single-hop boot endpoint: collapses setup/status + auth/me + settings + dashboard into ONE request!
  app.get('/api/session/bootstrap', async (c) => {
    const resolved = await resolveAuth(c);
    if (resolved) {
      shopInitializedCache = true;
      const [settingsRows, dashboard] = await Promise.all([
        db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1),
        computeDashboardStats(resolved.user.role),
      ]);
      const s = settingsRows[0];
      return c.json({
        initialized: true,
        user: resolved.user,
        settings: s ? formatShopSettingsDTO(s, resolved.user.role) : null,
        dashboard,
      });
    }

    let initialized = shopInitializedCache;
    if (!initialized) {
      const owners = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.role, 'OWNER'))
        .limit(1);
      initialized = owners.length > 0;
      if (initialized) shopInitializedCache = true;
    }

    return c.json({
      initialized,
      user: null,
      settings: null,
      dashboard: null,
    });
  });

  app.post('/api/setup/bootstrap', async (c) => {
    const existing = await db
      .select({ count: sql<number>`count(*)` })
      .from(schema.users)
      .where(eq(schema.users.role, 'OWNER'));
    if ((existing[0]?.count ?? 0) > 0) {
      return c.json({ error: 'Shop is already initialized' }, 409);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = BootstrapSetupSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const ownerId = newId();
    const passwordHash = await hashPassword(d.password);

    await db.transaction(async (tx) => {
      await tx.insert(schema.users).values({
        id: ownerId,
        name: d.ownerName,
        phone: d.ownerPhone,
        passwordHash,
        role: 'OWNER',
        maxDiscountPaise: 500_000_00,
        isActive: 1,
        createdAt: now,
      });

      const prefix = `${d.shopName.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'POS'}-${new Date().getFullYear()}-`;

      await tx.insert(schema.shopSettings).values({
        id: 1,
        shopName: d.shopName,
        tagline: d.tagline,
        proprietorName: d.ownerName,
        address: d.address,
        phone: d.shopPhone,
        gstin: d.gstin,
        stateCode: d.stateCode,
        upiId: d.upiId,
        invoicePrefix: prefix,
        nextInvoiceSeq: d.startingInvoiceSeq,
        defaultGstEnabled: 0,
        defaultGstMode: 'INCLUSIVE',
        defaultTheme: 'modern-blue',
        defaultPaperSize: 'A4',
        defaultSignMode: 'DIGITAL',
        defaultQrMode: 'DYNAMIC_BALANCE',
        primaryColor: d.primaryColor,
        declarationText:
          'Goods once sold will not be taken back or exchanged. Brand warranty is valid at authorized service centers with original box and invoice.',
        updatedAt: now,
      });
    });

    // Auto-issue session for newly created Owner
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken, env.SESSION_SECRET);
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const sessionId = newId();
    await db.insert(schema.sessions).values({
      id: sessionId,
      userId: ownerId,
      tokenHash,
      userAgent: c.req.header('User-Agent') ?? '',
      ipAddress: c.req.header('x-forwarded-for') ?? '',
      expiresAt,
      createdAt: now,
    });

    const ownerUser: AuthUser = {
      id: ownerId,
      name: d.ownerName,
      phone: d.ownerPhone,
      role: 'OWNER',
      maxDiscountPaise: 500_000_00,
    };
    shopInitializedCache = true;
    sessionCache.set(tokenHash, {
      sessionId,
      user: ownerUser,
      expiresAtMs: new Date(expiresAt).getTime(),
      cachedAtMs: Date.now(),
    });

    setCookie(c, SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    const settingsRows = await db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1);
    await runInBackground(c, writeAudit(ownerId, 'SHOP_BOOTSTRAP', 'shop_settings', '1', { shopName: d.shopName }));
    return c.json(
      {
        token: rawToken,
        user: ownerUser,
        settings: settingsRows[0] ? formatShopSettingsDTO(settingsRows[0], 'OWNER') : null,
      },
      201,
    );
  });

  // =========================================================================
  // AUTHENTICATION (RATE-LIMITED SCRYPT + REVOCABLE SESSIONS)
  // =========================================================================
  app.post('/api/auth/login', async (c) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
    const body = await c.req.json().catch(() => null);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid credentials format' }, 400);
    }

    const rateKey = `${ip}:${parsed.data.phone}`;
    const limit = loginLimiter.check(rateKey);
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSec));
      return c.json({ error: 'Too many login attempts. Please try again later.' }, 429);
    }

    // Fetch user + shop settings in parallel so login returns everything needed in ONE round-trip!
    const [found, settingsRows] = await Promise.all([
      db.select().from(schema.users).where(eq(schema.users.phone, parsed.data.phone)).limit(1),
      db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1),
    ]);

    const user = found[0];
    if (!user || !user.isActive) {
      return c.json({ error: 'Invalid phone number or password' }, 401);
    }

    const ok = await verifyPassword(parsed.data.password, user.passwordHash);
    if (!ok) {
      return c.json({ error: 'Invalid phone number or password' }, 401);
    }

    loginLimiter.reset(rateKey);
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken, env.SESSION_SECRET);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const sessionId = newId();

    await db.insert(schema.sessions).values({
      id: sessionId,
      userId: user.id,
      tokenHash,
      userAgent: c.req.header('User-Agent') ?? '',
      ipAddress: ip,
      expiresAt,
      createdAt: now,
    });

    const authUser: AuthUser = {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role as Role,
      maxDiscountPaise: user.maxDiscountPaise,
    };
    shopInitializedCache = true;
    sessionCache.set(tokenHash, {
      sessionId,
      user: authUser,
      expiresAtMs: new Date(expiresAt).getTime(),
      cachedAtMs: Date.now(),
    });

    setCookie(c, SESSION_COOKIE, rawToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });

    await runInBackground(c, writeAudit(user.id, 'AUTH_LOGIN', 'user', user.id, { ip }));

    return c.json({
      token: rawToken,
      user: authUser,
      settings: settingsRows[0] ? formatShopSettingsDTO(settingsRows[0], authUser.role) : null,
    });
  });

  app.post('/api/auth/logout', requireAuth, async (c) => {
    const sid = c.get('sessionId');
    for (const [k, v] of sessionCache.entries()) {
      if (v.sessionId === sid) sessionCache.delete(k);
    }
    await db.delete(schema.sessions).where(eq(schema.sessions.id, sid));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (c) => {
    return c.json({ user: c.get('user') });
  });

  // =========================================================================
  // STAFF MANAGEMENT (OWNER ONLY)
  // =========================================================================
  app.get('/api/staff', requireAuth, requireOwner, async (c) => {
    const list = await db
      .select({
        id: schema.users.id,
        name: schema.users.name,
        phone: schema.users.phone,
        role: schema.users.role,
        maxDiscountPaise: schema.users.maxDiscountPaise,
        isActive: schema.users.isActive,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .orderBy(desc(schema.users.createdAt));
    return c.json({ staff: list });
  });

  app.post('/api/staff', requireAuth, requireOwner, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateStaffSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.phone, parsed.data.phone))
      .limit(1);
    if (existing.length > 0) {
      return c.json({ error: 'A user with this phone number already exists' }, 409);
    }

    const id = newId();
    const now = new Date().toISOString();
    const passwordHash = await hashPassword(parsed.data.password);
    await db.insert(schema.users).values({
      id,
      name: parsed.data.name,
      phone: parsed.data.phone,
      passwordHash,
      role: 'STAFF',
      maxDiscountPaise: parsed.data.maxDiscountPaise,
      isActive: 1,
      createdAt: now,
    });
    await runInBackground(c, writeAudit(c.get('user').id, 'STAFF_CREATE', 'user', id, { name: parsed.data.name }));
    return c.json(
      {
        staff: {
          id,
          name: parsed.data.name,
          phone: parsed.data.phone,
          role: 'STAFF',
          maxDiscountPaise: parsed.data.maxDiscountPaise,
          isActive: 1,
        },
      },
      201,
    );
  });

  app.patch('/api/staff/:id', requireAuth, requireOwner, async (c) => {
    const targetId = c.req.param('id') ?? '';
    if (!targetId) return c.json({ error: 'Invalid staff ID' }, 400);
    const body = await c.req.json().catch(() => ({}));
    const updates: Partial<typeof schema.users.$inferInsert> = {};
    if (typeof body.isActive === 'boolean') updates.isActive = body.isActive ? 1 : 0;
    if (typeof body.maxDiscountPaise === 'number' && body.maxDiscountPaise >= 0) {
      updates.maxDiscountPaise = Math.round(body.maxDiscountPaise);
    }
    if (Object.keys(updates).length === 0) return c.json({ error: 'No valid fields' }, 400);

    await db.update(schema.users).set(updates).where(and(eq(schema.users.id, targetId), eq(schema.users.role, 'STAFF')));
    evictSessionCacheByUserId(targetId);
    if (updates.isActive === 0) {
      await db.delete(schema.sessions).where(eq(schema.sessions.userId, targetId));
    }
    await runInBackground(c, writeAudit(c.get('user').id, 'STAFF_UPDATE', 'user', targetId, updates));
    return c.json({ ok: true });
  });

  // =========================================================================
  // SHOP SETTINGS (CUSTOM PRIMARY COLOR, ALL 4 BILL TEMPLATES, LOGO & SIGN)
  // =========================================================================
  app.get('/api/settings', requireAuth, async (c) => {
    const rows = await db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1);
    const s = rows[0];
    if (!s) return c.json({ error: 'Shop not initialized' }, 404);
    const role = c.get('user').role;
    return c.json({
      settings: {
        ...s,
        defaultGstEnabled: Boolean(s.defaultGstEnabled),
        logoUrl: buildSignedMediaUrl(s.logoMediaKey, role),
        signatureUrl: buildSignedMediaUrl(s.signatureMediaKey, 'OWNER'), // Needed on printed bills for authenticated shop users
      },
    });
  });

  app.patch('/api/settings', requireAuth, requireOwner, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = ShopSettingsUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const updates: Partial<typeof schema.shopSettings.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (d.shopName !== undefined) updates.shopName = d.shopName;
    if (d.tagline !== undefined) updates.tagline = d.tagline;
    if (d.proprietorName !== undefined) updates.proprietorName = d.proprietorName;
    if (d.address !== undefined) updates.address = d.address;
    if (d.phone !== undefined) updates.phone = d.phone;
    if (d.gstin !== undefined) updates.gstin = d.gstin;
    if (d.stateCode !== undefined) updates.stateCode = d.stateCode;
    if (d.upiId !== undefined) updates.upiId = d.upiId;
    if (d.invoicePrefix !== undefined) updates.invoicePrefix = d.invoicePrefix;
    if (d.nextInvoiceSeq !== undefined) updates.nextInvoiceSeq = d.nextInvoiceSeq;
    if (d.defaultGstEnabled !== undefined) updates.defaultGstEnabled = d.defaultGstEnabled ? 1 : 0;
    if (d.defaultGstMode !== undefined) updates.defaultGstMode = d.defaultGstMode;
    if (d.defaultTheme !== undefined) updates.defaultTheme = d.defaultTheme;
    if (d.defaultPaperSize !== undefined) updates.defaultPaperSize = d.defaultPaperSize;
    if (d.defaultSignMode !== undefined) updates.defaultSignMode = d.defaultSignMode;
    if (d.defaultQrMode !== undefined) updates.defaultQrMode = d.defaultQrMode;
    if (d.primaryColor !== undefined) updates.primaryColor = d.primaryColor;
    if (d.declarationText !== undefined) updates.declarationText = d.declarationText;
    if (d.logoMediaKey !== undefined) updates.logoMediaKey = d.logoMediaKey;
    if (d.signatureMediaKey !== undefined) updates.signatureMediaKey = d.signatureMediaKey;

    await db.update(schema.shopSettings).set(updates).where(eq(schema.shopSettings.id, 1));
    await runInBackground(c, writeAudit(c.get('user').id, 'SETTINGS_UPDATE', 'shop_settings', '1', { keys: Object.keys(d) }));
    const rows = await db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1);
    const s = rows[0]!;
    return c.json({
      settings: {
        ...s,
        defaultGstEnabled: Boolean(s.defaultGstEnabled),
        logoUrl: buildSignedMediaUrl(s.logoMediaKey, 'OWNER'),
        signatureUrl: buildSignedMediaUrl(s.signatureMediaKey, 'OWNER'),
      },
    });
  });

  // =========================================================================
  // PRIVATE MEDIA UPLOAD & SHORT-LIVED HMAC-SIGNED ACCESS
  // =========================================================================
  app.post('/api/media/upload', requireAuth, async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.dataBase64 !== 'string') {
      return c.json({ error: 'Missing base64 image payload' }, 400);
    }
    const scope = body.scope === 'owner' ? 'owner' : 'shop';
    const rawB64 = body.dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const buffer = Buffer.from(rawB64, 'base64');

    try {
      const stored = await media.save(buffer, scope);
      await writeAudit(c.get('user').id, 'MEDIA_UPLOAD', 'media', stored.key, { scope, sizeBytes: stored.sizeBytes });
      const url = buildSignedMediaUrl(stored.key, c.get('user').role);
      return c.json({ key: stored.key, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, signedUrl: url }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Upload rejected' }, 400);
    }
  });

  app.get('/api/media/file/:key', async (c) => {
    const key = c.req.param('key') ?? '';
    const exp = Number(c.req.query('exp'));
    const scope = c.req.query('scope') === 'owner' ? 'owner' : 'shop';
    const sig = c.req.query('sig') ?? '';

    const keyScope = getMediaScopeFromKey(key);
    if (!keyScope || keyScope !== scope) {
      return c.json({ error: 'Invalid media key' }, 400);
    }
    if (!verifyMediaAccess(key, exp, scope, sig, env.MEDIA_SIGNING_SECRET)) {
      return c.json({ error: 'Forbidden: invalid or expired media signature' }, 403);
    }
    const file = await media.read(key);
    if (!file) return c.json({ error: 'Media not found' }, 404);

    return new Response(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': file.mimeType,
        'Cache-Control': 'private, max-age=120',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  // Owner-only helper to request signed URL for private customer ID proofs
  app.get('/api/media/sign/:key', requireAuth, requireOwner, (c) => {
    const key = c.req.param('key') ?? '';
    const url = buildSignedMediaUrl(key, 'OWNER');
    if (!url) return c.json({ error: 'Invalid key' }, 400);
    return c.json({ signedUrl: url });
  });

  // =========================================================================
  // INVENTORY — SERIALIZED MOBILES (NEW + SECOND-HAND / EXCHANGE)
  // =========================================================================
  app.get('/api/inventory/units', requireAuth, async (c) => {
    const statusFilter = c.req.query('status');
    const unitTypeFilter = c.req.query('unitType');
    const q = (c.req.query('q') ?? '').trim().toLowerCase();

    const rows = await db.select().from(schema.inventoryUnits).orderBy(desc(schema.inventoryUnits.createdAt));
    const role = c.get('user').role;

    const filtered = rows
      .filter((u) => (!statusFilter || u.status === statusFilter) && (!unitTypeFilter || u.unitType === unitTypeFilter))
      .filter((u) => {
        if (!q) return true;
        return (
          u.imei1.toLowerCase().includes(q) ||
          u.imei2.toLowerCase().includes(q) ||
          u.brand.toLowerCase().includes(q) ||
          u.model.toLowerCase().includes(q)
        );
      })
      .map((u) => sanitizeInventoryUnitForRole(u as unknown as Record<string, unknown>, role));

    return c.json({ units: filtered });
  });

  app.post('/api/inventory/units', requireAuth, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateMobileUnitSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const dup = await db
      .select({ id: schema.inventoryUnits.id })
      .from(schema.inventoryUnits)
      .where(eq(schema.inventoryUnits.imei1, d.imei1))
      .limit(1);
    if (dup.length > 0) {
      return c.json({ error: 'This IMEI 1 already exists in inventory' }, 409);
    }

    const now = new Date().toISOString();
    const id = newId();
    const record = {
      id,
      unitType: d.unitType,
      brand: d.brand,
      model: d.model,
      color: d.color,
      ramStorage: d.ramStorage,
      imei1: d.imei1,
      imei2: d.imei2 || '',
      serialNo: d.serialNo,
      hsnCode: d.hsnCode || '8517',
      supplierName: d.supplierName,
      supplierInvoiceNo: d.supplierInvoiceNo,
      purchasePricePaise: d.purchasePricePaise,
      sellingPricePaise: d.sellingPricePaise,
      warrantyMonths: d.warrantyMonths,
      conditionNotes: d.conditionNotes,
      boxPhotoKey: d.boxPhotoKey ?? null,
      buybackCustomerId: null,
      buybackIdProofKey: d.buybackIdProofKey ?? null,
      status: 'IN_STOCK',
      mdmEligible: 0,
      mdmDeviceId: null,
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(schema.inventoryUnits).values(record);
    await runInBackground(c, writeAudit(c.get('user').id, 'UNIT_CREATE', 'inventory_unit', id, { imei1: d.imei1, unitType: d.unitType }));

    return c.json({ unit: sanitizeInventoryUnitForRole(record, c.get('user').role) }, 201);
  });

  // =========================================================================
  // INVENTORY — ACCESSORIES & SPARE PARTS
  // =========================================================================
  app.get('/api/inventory/accessories', requireAuth, async (c) => {
    const rows = await db
      .select()
      .from(schema.inventoryAccessories)
      .orderBy(desc(schema.inventoryAccessories.updatedAt));
    const role = c.get('user').role;
    return c.json({
      accessories: rows.map((a) => sanitizeAccessoryForRole(a as unknown as Record<string, unknown>, role)),
    });
  });

  app.post('/api/inventory/accessories', requireAuth, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CreateAccessorySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const dup = await db
      .select({ id: schema.inventoryAccessories.id })
      .from(schema.inventoryAccessories)
      .where(eq(schema.inventoryAccessories.sku, d.sku))
      .limit(1);
    if (dup.length > 0) return c.json({ error: 'SKU already exists' }, 409);

    const id = newId();
    const now = new Date().toISOString();
    const record = { id, ...d, updatedAt: now };
    await db.insert(schema.inventoryAccessories).values(record);
    await runInBackground(c, writeAudit(c.get('user').id, 'ACCESSORY_CREATE', 'inventory_accessory', id, { sku: d.sku, qty: d.stockQty }));
    return c.json({ accessory: sanitizeAccessoryForRole(record, c.get('user').role) }, 201);
  });

  app.patch('/api/inventory/accessories/:id/stock', requireAuth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid ID' }, 400);
    const body = await c.req.json().catch(() => ({}));
    const delta = Number(body.deltaQty);
    if (!Number.isInteger(delta) || delta === 0) {
      return c.json({ error: 'Provide non-zero integer deltaQty' }, 400);
    }
    const existing = await db
      .select()
      .from(schema.inventoryAccessories)
      .where(eq(schema.inventoryAccessories.id, id))
      .limit(1);
    const acc = existing[0];
    if (!acc) return c.json({ error: 'Accessory not found' }, 404);
    const nextQty = acc.stockQty + delta;
    if (nextQty < 0) return c.json({ error: 'Stock cannot go below zero' }, 400);

    await db
      .update(schema.inventoryAccessories)
      .set({ stockQty: nextQty, updatedAt: new Date().toISOString() })
      .where(eq(schema.inventoryAccessories.id, id));
    await runInBackground(c, writeAudit(c.get('user').id, 'ACCESSORY_STOCK_ADJUST', 'inventory_accessory', id, { delta, nextQty }));
    return c.json({ ok: true, stockQty: nextQty });
  });

  // Sold Inventory Ledger: every active (non-VOID) sold mobile, second-hand phone, accessory & direct-billed item!
  app.get('/api/inventory/sold', requireAuth, async (c) => {
    const role = c.get('user').role;
    const q = (c.req.query('q') ?? '').trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const categoryFilter = (c.req.query('category') ?? 'ALL').toUpperCase();

    const rows = await db
      .select({
        item: schema.invoiceItems,
        invoiceId: schema.invoices.id,
        invoiceNo: schema.invoices.invoiceNo,
        billedAt: schema.invoices.billedAt,
        paymentStatus: schema.invoices.paymentStatus,
        customerId: schema.customers.id,
        customerName: schema.customers.name,
        customerPhone: schema.customers.phone,
        unitType: schema.inventoryUnits.unitType,
        unitBrand: schema.inventoryUnits.brand,
        unitModel: schema.inventoryUnits.model,
        unitColor: schema.inventoryUnits.color,
        unitRamStorage: schema.inventoryUnits.ramStorage,
        unitImei1: schema.inventoryUnits.imei1,
        unitImei2: schema.inventoryUnits.imei2,
        unitSerialNo: schema.inventoryUnits.serialNo,
        unitSupplierName: schema.inventoryUnits.supplierName,
      })
      .from(schema.invoiceItems)
      .innerJoin(schema.invoices, eq(schema.invoiceItems.invoiceId, schema.invoices.id))
      .innerJoin(schema.customers, eq(schema.invoices.customerId, schema.customers.id))
      .leftJoin(schema.inventoryUnits, eq(schema.invoiceItems.inventoryUnitId, schema.inventoryUnits.id))
      .orderBy(desc(schema.invoices.billedAt))
      .limit(500);

    const mapped = rows
      .filter((r) => r.paymentStatus !== 'VOID' && r.item.itemKind !== 'EXCHANGE_CREDIT')
      .map((r) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(r.item.metaJson || '{}') as Record<string, unknown>;
        } catch {
          meta = {};
        }

        const resolvedUnitType = String(r.unitType || meta.unitType || '').toUpperCase();
        let saleCategory: 'NEW_MOBILE' | 'USED_MOBILE' | 'ACCESSORY' | 'SERVICE';
        if (r.item.itemKind === 'MOBILE') {
          saleCategory =
            resolvedUnitType === 'SECONDHAND' || resolvedUnitType === 'EXCHANGE' ? 'USED_MOBILE' : 'NEW_MOBILE';
        } else if (r.item.itemKind === 'ACCESSORY') {
          saleCategory = 'ACCESSORY';
        } else {
          saleCategory = 'SERVICE';
        }

        const brand = r.unitBrand || (typeof meta.brand === 'string' ? meta.brand : '');
        const model = r.unitModel || (typeof meta.model === 'string' ? meta.model : '');
        const color = r.unitColor || (typeof meta.color === 'string' ? meta.color : '');
        const ramStorage = r.unitRamStorage || (typeof meta.ramStorage === 'string' ? meta.ramStorage : '');
        const imei1 = r.unitImei1 || (typeof meta.imei1 === 'string' ? meta.imei1 : '');
        const imei2 = r.unitImei2 || (typeof meta.imei2 === 'string' ? meta.imei2 : '');
        const serialNo = r.unitSerialNo || (typeof meta.serialNo === 'string' ? meta.serialNo : '');
        const directSale = Boolean(meta.directSale) || r.unitSupplierName === 'Direct Counter Sale' || (!r.item.inventoryUnitId && !r.item.accessoryId);

        const base = {
          id: r.item.id,
          invoiceId: r.invoiceId,
          invoiceNo: r.invoiceNo,
          billedAt: r.billedAt,
          paymentStatus: r.paymentStatus,
          customerId: r.customerId,
          customerName: r.customerName,
          customerPhone: r.customerPhone,
          itemKind: r.item.itemKind,
          saleCategory,
          description: r.item.description,
          brand,
          model,
          color,
          ramStorage,
          imei1,
          imei2,
          serialNo,
          qty: r.item.qty,
          unitRatePaise: r.item.unitRatePaise,
          lineTotalPaise: r.item.lineTotalPaise,
          directSale,
        };

        return role === 'OWNER' ? { ...base, costSnapshotPaise: r.item.costSnapshotPaise } : base;
      })
      .filter((row) => {
        if (categoryFilter !== 'ALL' && row.saleCategory !== categoryFilter) return false;
        if (!q) return true;
        return (
          row.description.toLowerCase().includes(q) ||
          row.brand.toLowerCase().includes(q) ||
          row.model.toLowerCase().includes(q) ||
          row.customerName.toLowerCase().includes(q) ||
          row.invoiceNo.toLowerCase().includes(q) ||
          row.imei1.toLowerCase().includes(q) ||
          row.imei2.toLowerCase().includes(q) ||
          row.serialNo.toLowerCase().includes(q) ||
          (qDigits.length >= 3 &&
            (row.customerPhone.includes(qDigits) || row.imei1.includes(qDigits) || row.imei2.includes(qDigits)))
        );
      });

    return c.json({
      items: mapped,
      summary: {
        totalCount: mapped.length,
        totalQty: mapped.reduce((s, item) => s + item.qty, 0),
        totalValuePaise: mapped.reduce((s, item) => s + item.lineTotalPaise, 0),
      },
    });
  });

  // =========================================================================
  // BILLING / INVOICES (ATOMIC TRANSACTION + EXCHANGE + UDHAR + EMI + PRINT QUEUE)
  // =========================================================================
  app.get('/api/invoices', requireAuth, async (c) => {
    const rows = await db
      .select({
        invoice: schema.invoices,
        customerName: schema.customers.name,
        customerPhone: schema.customers.phone,
      })
      .from(schema.invoices)
      .innerJoin(schema.customers, eq(schema.invoices.customerId, schema.customers.id))
      .orderBy(desc(schema.invoices.billedAt))
      .limit(200);

    return c.json({
      invoices: rows.map((r) => ({
        ...r.invoice,
        isGstInvoice: Boolean(r.invoice.isGstInvoice),
        customerName: r.customerName,
        customerPhone: r.customerPhone,
      })),
    });
  });

  app.get('/api/invoices/:id', requireAuth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid ID' }, 400);
    const role = c.get('user').role;
    const invRows = await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1);
    const inv = invRows[0];
    if (!inv) return c.json({ error: 'Invoice not found' }, 404);

    const [custRows, itemRows, payRows, settingsRows, creatorRows] = await Promise.all([
      db.select().from(schema.customers).where(eq(schema.customers.id, inv.customerId)).limit(1),
      db.select().from(schema.invoiceItems).where(eq(schema.invoiceItems.invoiceId, inv.id)),
      db.select().from(schema.payments).where(eq(schema.payments.invoiceId, inv.id)),
      db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1),
      db.select({ name: schema.users.name, role: schema.users.role }).from(schema.users).where(eq(schema.users.id, inv.createdBy)).limit(1),
    ]);

    const s = settingsRows[0];
    return c.json({
      invoice: { ...inv, isGstInvoice: Boolean(inv.isGstInvoice) },
      customer: custRows[0] ?? null,
      billedBy: creatorRows[0] ?? null,
      items: itemRows.map((it) => ({
        ...sanitizeInvoiceItemForRole(it as unknown as Record<string, unknown>, role),
        meta: JSON.parse(it.metaJson || '{}'),
      })),
      payments: payRows,
      shop: s
        ? {
            shopName: s.shopName,
            tagline: s.tagline,
            proprietorName: s.proprietorName,
            address: s.address,
            phone: s.phone,
            gstin: s.gstin,
            stateCode: s.stateCode,
            upiId: s.upiId,
            declarationText: s.declarationText,
            logoUrl: buildSignedMediaUrl(s.logoMediaKey, role),
            signatureUrl: buildSignedMediaUrl(s.signatureMediaKey, 'OWNER'),
          }
        : null,
    });
  });

  app.post('/api/invoices', requireAuth, async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = CreateInvoiceSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;

    // RBAC Check: Staff discount cap enforced strictly on server!
    if (user.role === 'STAFF' && d.discountPaise > user.maxDiscountPaise) {
      return c.json(
        {
          error: `Forbidden: discount exceeds staff limit of ₹${(user.maxDiscountPaise / 100).toFixed(2)}`,
        },
        403,
      );
    }

    const settingsRows = await db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1);
    const settings = settingsRows[0];
    if (!settings) return c.json({ error: 'Shop settings not initialized' }, 400);

    const paidTotalPaise = d.payments.reduce((acc, p) => acc + p.amountPaise, 0);
    const calc = calculateBill({
      items: d.items.map((it) => ({
        itemKind: it.itemKind,
        hsnCode: it.hsnCode,
        qty: it.qty,
        unitRatePaise: it.unitRatePaise,
        gstRatePercent: it.gstRatePercent,
      })),
      isGstInvoice: d.isGstInvoice,
      gstMode: d.gstMode,
      shopStateCode: settings.stateCode,
      placeOfSupply: d.placeOfSupply || settings.stateCode,
      discountPaise: d.discountPaise,
      paidTotalPaise,
    });

    if (paidTotalPaise > calc.grandTotalPaise) {
      return c.json({ error: 'Total payment cannot exceed invoice grand total' }, 400);
    }

    const now = new Date().toISOString();
    const invoiceId = newId();
    const publicShareToken = generatePublicBillToken(invoiceId, env.PUBLIC_BILL_SIGNING_SECRET);

    let finalInvoiceNo = '';
    let resolvedCustomerId = '';
    let createdPrintJobId: string | null = null;
    const insertedItemsForResponse: Array<Record<string, unknown>> = [];
    const insertedPaymentsForResponse: Array<{ id: string; method: string; amountPaise: number; referenceNo: string; paidAt: string }> = [];

    try {
      await db.transaction(async (tx) => {
        // 1. Upsert Customer by ID or 10-digit phone
        if (d.customer.id) {
          resolvedCustomerId = d.customer.id;
        } else {
          const existingCust = await tx
            .select()
            .from(schema.customers)
            .where(eq(schema.customers.phone, d.customer.phone))
            .limit(1);
          if (existingCust[0]) {
            resolvedCustomerId = existingCust[0].id;
            await tx
              .update(schema.customers)
              .set({
                name: d.customer.name,
                address: d.customer.address || existingCust[0].address,
                gstin: d.customer.gstin || existingCust[0].gstin,
                updatedAt: now,
              })
              .where(eq(schema.customers.id, resolvedCustomerId));
          } else {
            resolvedCustomerId = newId();
            await tx.insert(schema.customers).values({
              id: resolvedCustomerId,
              name: d.customer.name,
              phone: d.customer.phone,
              address: d.customer.address,
              gstin: d.customer.gstin,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        // 2. Atomic Invoice Sequence Number (or preserve offline-printed clientInvoiceNo!)
        if (d.clientInvoiceNo) {
          finalInvoiceNo = d.clientInvoiceNo;
        } else {
          const currentSettings = await tx
            .select()
            .from(schema.shopSettings)
            .where(eq(schema.shopSettings.id, 1))
            .limit(1);
          const seq = currentSettings[0]!.nextInvoiceSeq;
          finalInvoiceNo = `${currentSettings[0]!.invoicePrefix}${String(seq).padStart(4, '0')}`;
          await tx
            .update(schema.shopSettings)
            .set({ nextInvoiceSeq: seq + 1, updatedAt: now })
            .where(eq(schema.shopSettings.id, 1));
        }

        // 3. Validate & lock inventory stock atomically (Double-sell IMEI protection + Direct Counter Sale!)
        let firstSoldMobileUnitId: string | null = null;
        const costSnapshots: number[] = [];
        const resolvedUnitIds: Array<string | null> = [];

        for (let i = 0; i < d.items.length; i++) {
          const item = d.items[i]!;
          let costSnap = 0;
          let resolvedUnitId: string | null = item.inventoryUnitId ?? null;

          if (item.itemKind === 'MOBILE' && item.inventoryUnitId) {
            const uRows = await tx
              .select()
              .from(schema.inventoryUnits)
              .where(eq(schema.inventoryUnits.id, item.inventoryUnitId))
              .limit(1);
            const u = uRows[0];
            if (!u) throw new Error('NOT_FOUND:Mobile unit not found');
            if (u.status !== 'IN_STOCK') {
              throw new Error(`CONFLICT:IMEI ${u.imei1} is already ${u.status}`);
            }
            const res = await tx
              .update(schema.inventoryUnits)
              .set({ status: 'SOLD', updatedAt: now })
              .where(and(eq(schema.inventoryUnits.id, u.id), eq(schema.inventoryUnits.status, 'IN_STOCK')));
            if (res.rowsAffected === 0) {
              throw new Error(`CONFLICT:IMEI ${u.imei1} was sold concurrently`);
            }
            costSnap = u.purchasePricePaise;
            resolvedUnitId = u.id;
            if (!firstSoldMobileUnitId) firstSoldMobileUnitId = u.id;
          } else if (item.itemKind === 'MOBILE' && !item.inventoryUnitId) {
            // Direct Counter Mobile Sale (without pre-adding to inventory!)
            const directImei = (item.meta?.imei1 ?? '').replace(/\D/g, '');
            if (directImei.length === 15) {
              const existingRows = await tx
                .select()
                .from(schema.inventoryUnits)
                .where(eq(schema.inventoryUnits.imei1, directImei))
                .limit(1);
              const existing = existingRows[0];
              if (existing) {
                if (existing.status === 'SOLD') {
                  throw new Error(`CONFLICT:IMEI ${directImei} is already SOLD`);
                }
                await tx
                  .update(schema.inventoryUnits)
                  .set({ status: 'SOLD', sellingPricePaise: item.unitRatePaise, updatedAt: now })
                  .where(eq(schema.inventoryUnits.id, existing.id));
                costSnap = existing.purchasePricePaise;
                resolvedUnitId = existing.id;
              } else {
                const autoUnitId = newId();
                const directUnitType = item.meta?.unitType === 'SECONDHAND' ? 'SECONDHAND' : 'NEW';
                await tx.insert(schema.inventoryUnits).values({
                  id: autoUnitId,
                  unitType: directUnitType,
                  brand: (item.meta?.brand || item.description.split(' ')[0] || 'Mobile').slice(0, 60),
                  model: (item.meta?.model || item.description).slice(0, 80),
                  color: item.meta?.color || '',
                  ramStorage: item.meta?.ramStorage || '',
                  imei1: directImei,
                  imei2: (item.meta?.imei2 ?? '').replace(/\D/g, '').slice(0, 15),
                  serialNo: item.meta?.serialNo || '',
                  hsnCode: item.hsnCode || '8517',
                  supplierName: 'Direct Counter Sale',
                  supplierInvoiceNo: finalInvoiceNo,
                  purchasePricePaise: 0,
                  sellingPricePaise: item.unitRatePaise,
                  warrantyMonths: item.meta?.warrantyMonths ?? (directUnitType === 'SECONDHAND' ? 0 : 12),
                  conditionNotes: item.meta?.conditionNotes || '',
                  buybackCustomerId: null,
                  buybackIdProofKey: null,
                  status: 'SOLD',
                  mdmEligible: 0,
                  mdmDeviceId: null,
                  createdAt: now,
                  updatedAt: now,
                });
                resolvedUnitId = autoUnitId;
              }
              if (!firstSoldMobileUnitId && resolvedUnitId) firstSoldMobileUnitId = resolvedUnitId;
            }
          } else if (item.itemKind === 'ACCESSORY' && item.accessoryId) {
            const aRows = await tx
              .select()
              .from(schema.inventoryAccessories)
              .where(eq(schema.inventoryAccessories.id, item.accessoryId))
              .limit(1);
            const a = aRows[0];
            if (!a) throw new Error('NOT_FOUND:Accessory not found');
            if (a.stockQty < item.qty) {
              throw new Error(`CONFLICT:Insufficient stock for ${a.name} (available: ${a.stockQty})`);
            }
            await tx
              .update(schema.inventoryAccessories)
              .set({ stockQty: a.stockQty - item.qty, updatedAt: now })
              .where(eq(schema.inventoryAccessories.id, a.id));
            costSnap = a.purchasePricePaise * item.qty;
          } else if (item.itemKind === 'EXCHANGE_CREDIT' && item.meta?.imei1) {
            // Automatically add exchanged old phone into Second-Hand Inventory!
            const exImei = item.meta.imei1.replace(/\D/g, '');
            if (exImei.length === 15) {
              const dupEx = await tx
                .select({ id: schema.inventoryUnits.id })
                .from(schema.inventoryUnits)
                .where(eq(schema.inventoryUnits.imei1, exImei))
                .limit(1);
              if (dupEx.length === 0) {
                await tx.insert(schema.inventoryUnits).values({
                  id: newId(),
                  unitType: 'EXCHANGE',
                  brand: item.meta.brand || 'Used',
                  model: item.meta.model || item.description,
                  color: item.meta.color || '',
                  ramStorage: item.meta.ramStorage || '',
                  imei1: exImei,
                  imei2: item.meta.imei2 || '',
                  serialNo: '',
                  hsnCode: '8517',
                  supplierName: `Exchange: ${d.customer.name}`,
                  supplierInvoiceNo: finalInvoiceNo,
                  purchasePricePaise: Math.abs(item.unitRatePaise),
                  sellingPricePaise: Math.round(Math.abs(item.unitRatePaise) * 1.15),
                  warrantyMonths: 0,
                  conditionNotes: 'Received via Customer Exchange',
                  buybackCustomerId: resolvedCustomerId,
                  buybackIdProofKey: item.meta.exchangeSellerIdProofKey ?? null,
                  status: 'IN_STOCK',
                  mdmEligible: 0,
                  mdmDeviceId: null,
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }
          }
          costSnapshots.push(costSnap);
          resolvedUnitIds.push(resolvedUnitId);
        }

        // 4. Insert Invoice Header
        await tx.insert(schema.invoices).values({
          id: invoiceId,
          invoiceNo: finalInvoiceNo,
          invoiceType: d.invoiceType,
          customerId: resolvedCustomerId,
          createdBy: user.id,
          deviceOrigin: d.deviceOrigin,
          isGstInvoice: d.isGstInvoice ? 1 : 0,
          gstMode: d.gstMode,
          placeOfSupply: d.placeOfSupply || settings.stateCode,
          billTheme: d.billTheme,
          paperSize: d.paperSize,
          signMode: d.signMode,
          qrMode: d.qrMode,
          primaryColor: d.primaryColor || settings.primaryColor,
          subtotalPaise: calc.subtotalPaise,
          exchangeCreditPaise: calc.exchangeCreditPaise,
          discountPaise: calc.discountPaise,
          taxableTotalPaise: calc.taxableTotalPaise,
          cgstPaise: calc.cgstTotalPaise,
          sgstPaise: calc.sgstTotalPaise,
          igstPaise: calc.igstTotalPaise,
          grandTotalPaise: calc.grandTotalPaise,
          paidTotalPaise: calc.paidTotalPaise,
          balanceDuePaise: calc.balanceDuePaise,
          udharDueDate: d.udharDueDate,
          paymentStatus: calc.paymentStatus,
          publicShareToken,
          notes: d.notes,
          billedAt: now,
          createdAt: now,
          updatedAt: now,
        });

        // 5. Insert Invoice Line Items
        for (let i = 0; i < d.items.length; i++) {
          const rawItem = d.items[i]!;
          const computed = calc.lines[i]!;
          const itemRecord = {
            id: newId(),
            invoiceId,
            itemKind: computed.itemKind,
            inventoryUnitId: resolvedUnitIds[i] ?? rawItem.inventoryUnitId ?? null,
            accessoryId: rawItem.accessoryId ?? null,
            description: rawItem.description,
            metaJson: JSON.stringify(rawItem.meta ?? {}),
            hsnCode: computed.hsnCode,
            qty: computed.qty,
            unitRatePaise: computed.unitRatePaise,
            costSnapshotPaise: costSnapshots[i] ?? 0,
            gstRatePercent: computed.gstRatePercent,
            taxablePaise: computed.taxablePaise,
            cgstPaise: computed.cgstPaise,
            sgstPaise: computed.sgstPaise,
            igstPaise: computed.igstPaise,
            lineTotalPaise: computed.lineTotalPaise,
          };
          await tx.insert(schema.invoiceItems).values(itemRecord);
          insertedItemsForResponse.push({
            ...sanitizeInvoiceItemForRole(itemRecord as unknown as Record<string, unknown>, user.role),
            meta: rawItem.meta ?? {},
          });
        }

        // 6. Append Payment Splits
        for (const p of d.payments) {
          const payRowId = newId();
          await tx.insert(schema.payments).values({
            id: payRowId,
            invoiceId,
            customerId: resolvedCustomerId,
            method: p.method,
            amountPaise: p.amountPaise,
            referenceNo: p.referenceNo,
            financeProvider: p.financeProvider,
            receivedBy: user.id,
            paidAt: now,
            notes: '',
          });
          insertedPaymentsForResponse.push({
            id: payRowId,
            method: p.method,
            amountPaise: p.amountPaise,
            referenceNo: p.referenceNo,
            paidAt: now,
          });
        }

        // 7. Create Shop EMI Installment Schedule (MDM-Ready!) if balanceDue > 0 & emiPlan set
        if (calc.balanceDuePaise > 0 && d.emiPlan) {
          const emiPlanId = newId();
          await tx.insert(schema.emiPlans).values({
            id: emiPlanId,
            invoiceId,
            customerId: resolvedCustomerId,
            inventoryUnitId: firstSoldMobileUnitId,
            principalPaise: calc.balanceDuePaise,
            installmentCount: d.emiPlan.installmentCount,
            frequency: d.emiPlan.frequency,
            status: 'ACTIVE',
            mdmEnrolled: 0,
            lockStage: 'NONE',
            createdAt: now,
          });

          const baseInst = Math.floor(calc.balanceDuePaise / d.emiPlan.installmentCount);
          const rem = calc.balanceDuePaise - baseInst * d.emiPlan.installmentCount;
          for (let n = 0; n < d.emiPlan.installmentCount; n++) {
            await tx.insert(schema.emiInstallments).values({
              id: newId(),
              emiPlanId,
              installmentNo: n + 1,
              dueDate: addMonthsOrDays(d.emiPlan.firstDueDate, n, d.emiPlan.frequency),
              amountDuePaise: n === d.emiPlan.installmentCount - 1 ? baseInst + rem : baseInst,
              amountPaidPaise: 0,
              status: 'PENDING',
            });
          }
        }

        // 8. Remote Print Queue Entry (Owner Phone -> Shop PC!)
        if (d.sendToShopPrintQueue) {
          createdPrintJobId = newId();
          await tx.insert(schema.printQueue).values({
            id: createdPrintJobId,
            invoiceId,
            requestedBy: user.id,
            paperSize: d.paperSize,
            copies: 1,
            status: 'PENDING',
            createdAt: now,
          });
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invoice creation failed';
      if (msg.startsWith('CONFLICT:')) return c.json({ error: msg.slice(9) }, 409);
      if (msg.startsWith('NOT_FOUND:')) return c.json({ error: msg.slice(10) }, 404);
      throw err;
    }

    await runInBackground(
      c,
      writeAudit(user.id, 'INVOICE_CREATE', 'invoice', invoiceId, {
        invoiceNo: finalInvoiceNo,
        grandTotalPaise: calc.grandTotalPaise,
        balanceDuePaise: calc.balanceDuePaise,
      }),
    );

    if (createdPrintJobId) {
      await runInBackground(
        c,
        realtime.publishPrintEvent({
          type: 'print_job.created',
          jobId: createdPrintJobId,
          invoiceId,
          invoiceNo: finalInvoiceNo,
          customerName: d.customer.name,
          grandTotalPaise: calc.grandTotalPaise,
          paperSize: d.paperSize,
          requestedByName: user.name,
          createdAt: now,
        }),
      );
    }

    const fullInvoice = {
      invoice: {
        id: invoiceId,
        invoiceNo: finalInvoiceNo,
        invoiceType: d.invoiceType,
        billedAt: now,
        isGstInvoice: d.isGstInvoice,
        gstMode: d.gstMode,
        placeOfSupply: d.placeOfSupply || settings.stateCode,
        billTheme: d.billTheme,
        paperSize: d.paperSize,
        signMode: d.signMode,
        qrMode: d.qrMode,
        primaryColor: d.primaryColor || settings.primaryColor,
        subtotalPaise: calc.subtotalPaise,
        exchangeCreditPaise: calc.exchangeCreditPaise,
        discountPaise: calc.discountPaise,
        taxableTotalPaise: calc.taxableTotalPaise,
        cgstPaise: calc.cgstTotalPaise,
        sgstPaise: calc.sgstTotalPaise,
        igstPaise: calc.igstTotalPaise,
        grandTotalPaise: calc.grandTotalPaise,
        paidTotalPaise: calc.paidTotalPaise,
        balanceDuePaise: calc.balanceDuePaise,
        udharDueDate: d.udharDueDate,
        paymentStatus: calc.paymentStatus,
        publicShareToken,
        notes: d.notes,
      },
      customer: {
        id: resolvedCustomerId,
        name: d.customer.name,
        phone: d.customer.phone,
        address: d.customer.address,
        gstin: d.customer.gstin,
      },
      billedBy: { name: user.name, role: user.role },
      items: insertedItemsForResponse,
      payments: insertedPaymentsForResponse,
      shop: {
        shopName: settings.shopName,
        tagline: settings.tagline,
        proprietorName: settings.proprietorName,
        address: settings.address,
        phone: settings.phone,
        gstin: settings.gstin,
        stateCode: settings.stateCode,
        upiId: settings.upiId,
        declarationText: settings.declarationText,
        logoUrl: buildSignedMediaUrl(settings.logoMediaKey, user.role),
        signatureUrl: buildSignedMediaUrl(settings.signatureMediaKey, 'OWNER'),
      },
    };

    return c.json(
      {
        invoice: {
          id: invoiceId,
          invoiceNo: finalInvoiceNo,
          publicShareToken,
          grandTotalPaise: calc.grandTotalPaise,
          paidTotalPaise: calc.paidTotalPaise,
          balanceDuePaise: calc.balanceDuePaise,
          paymentStatus: calc.paymentStatus,
          printJobId: createdPrintJobId,
        },
        fullInvoice,
      },
      201,
    );
  });

  // Void Invoice (OWNER ONLY — restores stock & logs immutable audit!)
  app.post('/api/invoices/:id/void', requireAuth, requireOwner, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid ID' }, 400);
    const invRows = await db.select().from(schema.invoices).where(eq(schema.invoices.id, id)).limit(1);
    const inv = invRows[0];
    if (!inv) return c.json({ error: 'Invoice not found' }, 404);
    if (inv.paymentStatus === 'VOID') return c.json({ error: 'Invoice is already voided' }, 409);

    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      const items = await tx.select().from(schema.invoiceItems).where(eq(schema.invoiceItems.invoiceId, id));
      for (const it of items) {
        if (it.itemKind === 'MOBILE' && it.inventoryUnitId) {
          const uRow = (
            await tx.select().from(schema.inventoryUnits).where(eq(schema.inventoryUnits.id, it.inventoryUnitId)).limit(1)
          )[0];
          if (uRow) {
            await tx
              .update(schema.inventoryUnits)
              .set({
                status: uRow.supplierName === 'Direct Counter Sale' ? 'RETURNED' : 'IN_STOCK',
                updatedAt: now,
              })
              .where(eq(schema.inventoryUnits.id, uRow.id));
          }
        } else if (it.itemKind === 'ACCESSORY' && it.accessoryId) {
          await tx
            .update(schema.inventoryAccessories)
            .set({ stockQty: sql`${schema.inventoryAccessories.stockQty} + ${it.qty}`, updatedAt: now })
            .where(eq(schema.inventoryAccessories.id, it.accessoryId));
        } else if (it.itemKind === 'EXCHANGE_CREDIT') {
          await tx
            .update(schema.inventoryUnits)
            .set({ status: 'RETURNED', updatedAt: now })
            .where(
              and(
                eq(schema.inventoryUnits.unitType, 'EXCHANGE'),
                eq(schema.inventoryUnits.supplierInvoiceNo, inv.invoiceNo),
                eq(schema.inventoryUnits.status, 'IN_STOCK'),
              ),
            );
        }
      }

      // Cancel any Shop EMI plans & installments linked to this voided bill so they never count in ledger
      const linkedEmis = await tx.select({ id: schema.emiPlans.id }).from(schema.emiPlans).where(eq(schema.emiPlans.invoiceId, id));
      for (const plan of linkedEmis) {
        await tx.update(schema.emiPlans).set({ status: 'CANCELLED' }).where(eq(schema.emiPlans.id, plan.id));
        await tx
          .update(schema.emiInstallments)
          .set({ status: 'CANCELLED' })
          .where(eq(schema.emiInstallments.emiPlanId, plan.id));
      }

      // Dismiss any pending print jobs for the voided invoice
      await tx
        .update(schema.printQueue)
        .set({ status: 'DISMISSED' })
        .where(and(eq(schema.printQueue.invoiceId, id), eq(schema.printQueue.status, 'PENDING')));

      await tx
        .update(schema.invoices)
        .set({ paymentStatus: 'VOID', balanceDuePaise: 0, updatedAt: now })
        .where(eq(schema.invoices.id, id));
    });

    await runInBackground(c, writeAudit(c.get('user').id, 'INVOICE_VOID', 'invoice', id, { invoiceNo: inv.invoiceNo }));
    return c.json({ ok: true });
  });

  // =========================================================================
  // PUBLIC CUSTOMER WHATSAPP BILL LINK (ANTI-IDOR, STRICT SANITIZED PROJECTION)
  // =========================================================================
  app.get('/api/public/bill/:token', async (c) => {
    const token = c.req.param('token') ?? '';
    if (!verifyPublicBillTokenFormat(token)) {
      return c.json({ error: 'Invoice link invalid or expired' }, 404);
    }

    const invRows = await db
      .select()
      .from(schema.invoices)
      .where(eq(schema.invoices.publicShareToken, token))
      .limit(1);
    const inv = invRows[0];
    if (!inv || inv.paymentStatus === 'VOID') {
      return c.json({ error: 'Invoice not found' }, 404);
    }

    const [custRows, itemRows, payRows, settingsRows] = await Promise.all([
      db
        .select({ name: schema.customers.name, phone: schema.customers.phone, address: schema.customers.address, gstin: schema.customers.gstin })
        .from(schema.customers)
        .where(eq(schema.customers.id, inv.customerId))
        .limit(1),
      db.select().from(schema.invoiceItems).where(eq(schema.invoiceItems.invoiceId, inv.id)),
      db
        .select({ method: schema.payments.method, amountPaise: schema.payments.amountPaise, paidAt: schema.payments.paidAt })
        .from(schema.payments)
        .where(eq(schema.payments.invoiceId, inv.id)),
      db.select().from(schema.shopSettings).where(eq(schema.shopSettings.id, 1)).limit(1),
    ]);

    const s = settingsRows[0];
    // STRICT BUYER-SAFE DTO: Zero costSnapshotPaise, zero internal user IDs, zero staff notes!
    return c.json({
      invoice: {
        invoiceNo: inv.invoiceNo,
        invoiceType: inv.invoiceType,
        billedAt: inv.billedAt,
        isGstInvoice: Boolean(inv.isGstInvoice),
        gstMode: inv.gstMode,
        placeOfSupply: inv.placeOfSupply,
        billTheme: inv.billTheme,
        paperSize: inv.paperSize,
        signMode: inv.signMode,
        qrMode: inv.qrMode,
        primaryColor: inv.primaryColor,
        subtotalPaise: inv.subtotalPaise,
        exchangeCreditPaise: inv.exchangeCreditPaise,
        discountPaise: inv.discountPaise,
        taxableTotalPaise: inv.taxableTotalPaise,
        cgstPaise: inv.cgstPaise,
        sgstPaise: inv.sgstPaise,
        igstPaise: inv.igstPaise,
        grandTotalPaise: inv.grandTotalPaise,
        paidTotalPaise: inv.paidTotalPaise,
        balanceDuePaise: inv.balanceDuePaise,
        udharDueDate: inv.udharDueDate,
        paymentStatus: inv.paymentStatus,
      },
      customer: custRows[0] ?? null,
      items: itemRows.map((it) => ({
        itemKind: it.itemKind,
        description: it.description,
        hsnCode: it.hsnCode,
        qty: it.qty,
        unitRatePaise: it.unitRatePaise,
        gstRatePercent: it.gstRatePercent,
        taxablePaise: it.taxablePaise,
        cgstPaise: it.cgstPaise,
        sgstPaise: it.sgstPaise,
        igstPaise: it.igstPaise,
        lineTotalPaise: it.lineTotalPaise,
        meta: JSON.parse(it.metaJson || '{}'),
      })),
      payments: payRows,
      shop: s
        ? {
            shopName: s.shopName,
            tagline: s.tagline,
            proprietorName: s.proprietorName,
            address: s.address,
            phone: s.phone,
            gstin: s.gstin,
            stateCode: s.stateCode,
            upiId: s.upiId,
            declarationText: s.declarationText,
            logoUrl: buildSignedMediaUrl(s.logoMediaKey, 'PUBLIC'),
            signatureUrl: inv.signMode === 'DIGITAL' ? buildSignedMediaUrl(s.signatureMediaKey, 'OWNER') : null,
          }
        : null,
    });
  });

  // =========================================================================
  // CUSTOMERS DIRECTORY, INSTANT PHONE LOOKUP, UDHAR KHATA & PARTIAL REPAYMENTS
  // =========================================================================
  app.get('/api/customers', requireAuth, async (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase();

    // Fast batched read: customers + SQL-aggregated invoice balances (zero full-table invoice scans!)
    const [custRows, aggRes] = await Promise.all([
      db.select().from(schema.customers).orderBy(desc(schema.customers.updatedAt)),
      client.execute({
        sql: `SELECT customer_id,
                     COUNT(*) AS invoice_count,
                     COALESCE(SUM(grand_total_paise), 0) AS total_billed,
                     COALESCE(SUM(balance_due_paise), 0) AS total_due,
                     MIN(CASE WHEN balance_due_paise > 0 AND udhar_due_date != '' THEN udhar_due_date ELSE NULL END) AS next_due_date
              FROM invoices
              WHERE payment_status != 'VOID'
              GROUP BY customer_id`,
        args: [],
      }),
    ]);

    const balanceMap = new Map<string, { invoiceCount: number; totalBilled: number; totalDue: number; nextDueDate: string }>();
    for (const row of aggRes.rows) {
      balanceMap.set(String(row.customer_id), {
        invoiceCount: Number(row.invoice_count ?? 0),
        totalBilled: Number(row.total_billed ?? 0),
        totalDue: Number(row.total_due ?? 0),
        nextDueDate: row.next_due_date ? String(row.next_due_date) : '',
      });
    }

    const mapped = custRows
      .filter((cu) => {
        if (!q) return true;
        return (
          cu.phone.includes(q.replace(/\D/g, '') || q) ||
          cu.name.toLowerCase().includes(q) ||
          cu.address.toLowerCase().includes(q)
        );
      })
      .map((cu) => {
        const stats = balanceMap.get(cu.id) ?? { invoiceCount: 0, totalBilled: 0, totalDue: 0, nextDueDate: '' };
        return {
          id: cu.id,
          name: cu.name,
          phone: cu.phone,
          address: cu.address,
          gstin: cu.gstin,
          notes: cu.notes,
          invoiceCount: stats.invoiceCount,
          totalBilledPaise: stats.totalBilled,
          totalDuePaise: stats.totalDue,
          nextDueDate: stats.nextDueDate,
        };
      });

    return c.json({ customers: mapped });
  });

  app.get('/api/customers/lookup', requireAuth, async (c) => {
    const rawPhone = (c.req.query('phone') ?? '').replace(/\D/g, '').slice(-10);
    if (rawPhone.length < 4) {
      return c.json({ customer: null });
    }
    const found = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.phone, rawPhone))
      .limit(1);
    const cu = found[0];
    if (!cu) return c.json({ customer: null });

    const balRes = await client.execute({
      sql: `SELECT COUNT(*) AS invoice_count,
                   COALESCE(SUM(grand_total_paise), 0) AS total_billed,
                   COALESCE(SUM(balance_due_paise), 0) AS total_due,
                   MIN(CASE WHEN balance_due_paise > 0 AND udhar_due_date != '' THEN udhar_due_date ELSE NULL END) AS next_due_date
            FROM invoices
            WHERE customer_id = ? AND payment_status != 'VOID'`,
      args: [cu.id],
    });
    const r = balRes.rows[0];
    return c.json({
      customer: {
        id: cu.id,
        name: cu.name,
        phone: cu.phone,
        address: cu.address,
        gstin: cu.gstin,
        notes: cu.notes,
        invoiceCount: Number(r?.invoice_count ?? 0),
        totalBilledPaise: Number(r?.total_billed ?? 0),
        totalDuePaise: Number(r?.total_due ?? 0),
        nextDueDate: r?.next_due_date ? String(r.next_due_date) : '',
      },
    });
  });

  // Save or Upsert Customer directly into shop Customer Directory (by 10-digit phone — zero duplicates!)
  app.post('/api/customers', requireAuth, async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = CustomerInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const now = new Date().toISOString();

    const existing = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.phone, d.phone))
      .limit(1);

    if (existing[0]) {
      const updated = {
        name: d.name,
        address: d.address || existing[0].address,
        gstin: d.gstin || existing[0].gstin,
        notes: d.notes || existing[0].notes,
        updatedAt: now,
      };
      await db.update(schema.customers).set(updated).where(eq(schema.customers.id, existing[0].id));
      await runInBackground(c, writeAudit(c.get('user').id, 'CUSTOMER_UPDATE', 'customer', existing[0].id, { phone: d.phone }));
      return c.json(
        {
          existed: true,
          customer: {
            id: existing[0].id,
            phone: existing[0].phone,
            ...updated,
            invoiceCount: 0,
            totalBilledPaise: 0,
            totalDuePaise: 0,
            nextDueDate: '',
          },
        },
        200,
      );
    }

    const id = newId();
    const record = {
      id,
      name: d.name,
      phone: d.phone,
      address: d.address,
      gstin: d.gstin,
      idProofMediaKey: null,
      notes: d.notes,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(schema.customers).values(record);
    await runInBackground(c, writeAudit(c.get('user').id, 'CUSTOMER_CREATE', 'customer', id, { phone: d.phone }));
    return c.json(
      {
        existed: false,
        customer: {
          id,
          name: record.name,
          phone: record.phone,
          address: record.address,
          gstin: record.gstin,
          notes: record.notes,
          invoiceCount: 0,
          totalBilledPaise: 0,
          totalDuePaise: 0,
          nextDueDate: '',
        },
      },
      201,
    );
  });

  app.patch('/api/customers/:id', requireAuth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid customer ID' }, 400);
    const body = await c.req.json().catch(() => null);
    const parsed = CustomerUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const existing = await db.select().from(schema.customers).where(eq(schema.customers.id, id)).limit(1);
    if (!existing[0]) return c.json({ error: 'Customer not found' }, 404);

    if (parsed.data.phone && parsed.data.phone !== existing[0].phone) {
      const dup = await db
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(eq(schema.customers.phone, parsed.data.phone))
        .limit(1);
      if (dup.length > 0) {
        return c.json({ error: 'Another customer already uses this 10-digit mobile number' }, 409);
      }
    }

    const updates: Partial<typeof schema.customers.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone;
    if (parsed.data.address !== undefined) updates.address = parsed.data.address;
    if (parsed.data.gstin !== undefined) updates.gstin = parsed.data.gstin;
    if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;

    await db.update(schema.customers).set(updates).where(eq(schema.customers.id, id));
    await runInBackground(c, writeAudit(c.get('user').id, 'CUSTOMER_UPDATE', 'customer', id, updates));
    const fresh = (await db.select().from(schema.customers).where(eq(schema.customers.id, id)).limit(1))[0]!;
    return c.json({
      customer: {
        id: fresh.id,
        name: fresh.name,
        phone: fresh.phone,
        address: fresh.address,
        gstin: fresh.gstin,
        notes: fresh.notes,
      },
    });
  });

  app.get('/api/customers/:id/ledger', requireAuth, async (c) => {
    const customerId = c.req.param('id') ?? '';
    if (!customerId) return c.json({ error: 'Invalid customer ID' }, 400);
    const cust = (await db.select().from(schema.customers).where(eq(schema.customers.id, customerId)).limit(1))[0];
    if (!cust) return c.json({ error: 'Customer not found' }, 404);

    const [invs, pays, emis, repairs] = await Promise.all([
      db.select().from(schema.invoices).where(eq(schema.invoices.customerId, customerId)).orderBy(desc(schema.invoices.billedAt)),
      db.select().from(schema.payments).where(eq(schema.payments.customerId, customerId)).orderBy(desc(schema.payments.paidAt)),
      db.select().from(schema.emiPlans).where(eq(schema.emiPlans.customerId, customerId)),
      db.select().from(schema.repairJobs).where(eq(schema.repairJobs.customerId, customerId)).orderBy(desc(schema.repairJobs.createdAt)),
    ]);

    const voidInvoiceIds = new Set(invs.filter((i) => i.paymentStatus === 'VOID').map((i) => i.id));
    const activeInvoices = invs.filter((i) => i.paymentStatus !== 'VOID');
    const activePayments = pays.filter((p) => !p.invoiceId || !voidInvoiceIds.has(p.invoiceId));
    const activeEmis = emis.filter((e) => e.status !== 'CANCELLED' && (!e.invoiceId || !voidInvoiceIds.has(e.invoiceId)));

    const emiWithInstallments = await Promise.all(
      activeEmis.map(async (plan) => ({
        ...plan,
        installments: (
          await db.select().from(schema.emiInstallments).where(eq(schema.emiInstallments.emiPlanId, plan.id))
        ).filter((inst) => inst.status !== 'CANCELLED'),
      })),
    );

    const totalBilledPaise = activeInvoices.reduce((s, i) => s + i.grandTotalPaise, 0);
    const totalPaidPaise = activePayments.reduce((s, p) => s + p.amountPaise, 0);
    const totalDuePaise = activeInvoices.reduce((s, i) => s + i.balanceDuePaise, 0);

    return c.json({
      customer: { id: cust.id, name: cust.name, phone: cust.phone, address: cust.address, gstin: cust.gstin, notes: cust.notes },
      totalBilledPaise,
      totalPaidPaise,
      totalDuePaise,
      invoices: activeInvoices,
      payments: activePayments,
      emiPlans: emiWithInstallments,
      repairs,
    });
  });

  app.post('/api/payments', requireAuth, async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = RecordPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const now = new Date().toISOString();
    const payId = newId();

    let updatedBalance = 0;

    try {
      await db.transaction(async (tx) => {
        if (d.invoiceId) {
          const inv = (await tx.select().from(schema.invoices).where(eq(schema.invoices.id, d.invoiceId)).limit(1))[0];
          if (!inv) throw new Error('NOT_FOUND:Invoice not found');
          if (inv.paymentStatus === 'VOID') throw new Error('CONFLICT:Cannot record payment on voided invoice');
          if (d.amountPaise > inv.balanceDuePaise) {
            throw new Error('CONFLICT:Payment exceeds pending balance on this invoice');
          }
          const nextPaid = inv.paidTotalPaise + d.amountPaise;
          updatedBalance = inv.balanceDuePaise - d.amountPaise;
          const nextStatus = updatedBalance === 0 ? 'PAID' : 'PARTIAL';

          await tx
            .update(schema.invoices)
            .set({ paidTotalPaise: nextPaid, balanceDuePaise: updatedBalance, paymentStatus: nextStatus, updatedAt: now })
            .where(eq(schema.invoices.id, inv.id));
        }

        if (d.emiInstallmentId) {
          const inst = (
            await tx.select().from(schema.emiInstallments).where(eq(schema.emiInstallments.id, d.emiInstallmentId)).limit(1)
          )[0];
          if (inst) {
            const nextInstPaid = Math.min(inst.amountDuePaise, inst.amountPaidPaise + d.amountPaise);
            const instStatus = nextInstPaid >= inst.amountDuePaise ? 'PAID' : 'PARTIAL';
            await tx
              .update(schema.emiInstallments)
              .set({ amountPaidPaise: nextInstPaid, status: instStatus, paidAt: instStatus === 'PAID' ? now : null })
              .where(eq(schema.emiInstallments.id, inst.id));
          }
        }

        await tx.insert(schema.payments).values({
          id: payId,
          invoiceId: d.invoiceId ?? null,
          customerId: d.customerId,
          emiInstallmentId: d.emiInstallmentId ?? null,
          method: d.method,
          amountPaise: d.amountPaise,
          referenceNo: d.referenceNo,
          financeProvider: '',
          receivedBy: user.id,
          paidAt: now,
          notes: d.notes,
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Payment failed';
      if (msg.startsWith('CONFLICT:')) return c.json({ error: msg.slice(9) }, 409);
      if (msg.startsWith('NOT_FOUND:')) return c.json({ error: msg.slice(10) }, 404);
      throw err;
    }

    await runInBackground(
      c,
      writeAudit(user.id, 'PAYMENT_RECORD', 'payment', payId, {
        customerId: d.customerId,
        invoiceId: d.invoiceId,
        amountPaise: d.amountPaise,
        method: d.method,
      }),
    );

    return c.json({ payment: { id: payId, amountPaise: d.amountPaise, remainingInvoiceBalancePaise: updatedBalance } }, 201);
  });

  // =========================================================================
  // MOBILE REPAIRING JOB CARDS
  // =========================================================================
  app.get('/api/repairs', requireAuth, async (c) => {
    const rows = await db
      .select({
        job: schema.repairJobs,
        customerName: schema.customers.name,
        customerPhone: schema.customers.phone,
      })
      .from(schema.repairJobs)
      .innerJoin(schema.customers, eq(schema.repairJobs.customerId, schema.customers.id))
      .orderBy(desc(schema.repairJobs.createdAt));

    return c.json({
      repairs: rows.map((r) => ({
        ...r.job,
        checklist: JSON.parse(r.job.checklistJson || '{}'),
        intakePhotoKeys: JSON.parse(r.job.intakePhotosJson || '[]'),
        customerName: r.customerName,
        customerPhone: r.customerPhone,
      })),
    });
  });

  app.post('/api/repairs', requireAuth, async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = CreateRepairJobSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const d = parsed.data;
    const now = new Date().toISOString();

    let customerId = '';
    const existing = await db.select().from(schema.customers).where(eq(schema.customers.phone, d.customerPhone)).limit(1);
    if (existing[0]) {
      customerId = existing[0].id;
    } else {
      customerId = newId();
      await db.insert(schema.customers).values({
        id: customerId,
        name: d.customerName,
        phone: d.customerPhone,
        address: d.customerAddress,
        createdAt: now,
        updatedAt: now,
      });
    }

    const totalJobs = (await db.select({ count: sql<number>`count(*)` }).from(schema.repairJobs))[0]?.count ?? 0;
    const jobNo = `JOB-${new Date().getFullYear()}-${String(totalJobs + 1).padStart(4, '0')}`;
    const id = newId();

    await db.insert(schema.repairJobs).values({
      id,
      jobNo,
      customerId,
      deviceBrand: d.deviceBrand,
      deviceModel: d.deviceModel,
      imeiOrSerial: d.imeiOrSerial,
      faultDescription: d.faultDescription,
      checklistJson: JSON.stringify(d.checklist),
      intakePhotosJson: JSON.stringify(d.intakePhotoKeys),
      estimatedCostPaise: d.estimatedCostPaise,
      advancePaidPaise: d.advancePaidPaise,
      status: 'RECEIVED',
      promisedDate: d.promisedDate,
      notes: '',
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    });

    await runInBackground(c, writeAudit(user.id, 'REPAIR_CREATE', 'repair_job', id, { jobNo }));
    return c.json({ repair: { id, jobNo, status: 'RECEIVED' } }, 201);
  });

  app.patch('/api/repairs/:id', requireAuth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid ID' }, 400);
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateRepairStatusSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);

    const updates: Partial<typeof schema.repairJobs.$inferInsert> = {
      status: parsed.data.status,
      updatedAt: new Date().toISOString(),
    };
    if (parsed.data.estimatedCostPaise !== undefined) updates.estimatedCostPaise = parsed.data.estimatedCostPaise;
    if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;

    await db.update(schema.repairJobs).set(updates).where(eq(schema.repairJobs.id, id));
    await runInBackground(c, writeAudit(c.get('user').id, 'REPAIR_UPDATE', 'repair_job', id, { status: parsed.data.status }));
    return c.json({ ok: true });
  });

  // =========================================================================
  // LIVE REMOTE PRINT QUEUE (OWNER PHONE -> SHOP WINDOWS PC)
  // =========================================================================
  app.get('/api/print-queue', requireAuth, async (c) => {
    const jobs = await db
      .select({
        id: schema.printQueue.id,
        invoiceId: schema.printQueue.invoiceId,
        paperSize: schema.printQueue.paperSize,
        copies: schema.printQueue.copies,
        status: schema.printQueue.status,
        createdAt: schema.printQueue.createdAt,
        printedAt: schema.printQueue.printedAt,
        invoiceNo: schema.invoices.invoiceNo,
        grandTotalPaise: schema.invoices.grandTotalPaise,
        customerName: schema.customers.name,
        requestedByName: schema.users.name,
      })
      .from(schema.printQueue)
      .innerJoin(schema.invoices, eq(schema.printQueue.invoiceId, schema.invoices.id))
      .innerJoin(schema.customers, eq(schema.invoices.customerId, schema.customers.id))
      .innerJoin(schema.users, eq(schema.printQueue.requestedBy, schema.users.id))
      .orderBy(desc(schema.printQueue.createdAt))
      .limit(50);

    return c.json({ jobs });
  });

  app.post('/api/print-queue/:id/mark-printed', requireAuth, async (c) => {
    const id = c.req.param('id') ?? '';
    if (!id) return c.json({ error: 'Invalid ID' }, 400);
    const now = new Date().toISOString();
    await db.update(schema.printQueue).set({ status: 'PRINTED', printedAt: now }).where(eq(schema.printQueue.id, id));
    return c.json({ ok: true });
  });

  // Phone-to-PC Live Barcode/QR Scan Relay (authenticated shop devices only!)
  app.post('/api/scanner/relay', requireAuth, async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = ScanRelayPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Invalid scanned payload', details: parsed.error.flatten() }, 400);
    }
    const event = {
      type: 'scan.imei' as const,
      imeis: parsed.data.imeis,
      serialNo: parsed.data.serialNo ?? null,
      rawCode: parsed.data.rawCode,
      target: parsed.data.target,
      scannedByName: user.name,
      scannedAt: new Date().toISOString(),
    };
    await runInBackground(c, realtime.publishScanEvent(event));
    return c.json({ ok: true, relayed: event });
  });

  app.get('/api/print-queue/stream', requireAuth, (c) => {
    return streamSSE(c, async (stream) => {
      const unsub = realtime.subscribe((evt) => {
        void stream.writeSSE({ event: evt.type, data: JSON.stringify(evt) });
      });
      await stream.writeSSE({ event: 'connected', data: JSON.stringify({ ok: true }) });
      stream.onAbort(() => {
        unsub();
      });
      // Keep SSE connection alive with periodic heartbeat
      while (!stream.closed) {
        await stream.sleep(25000);
        if (!stream.closed) {
          await stream.writeSSE({ event: 'ping', data: '{}' });
        }
      }
      unsub();
    });
  });

  // =========================================================================
  // DASHBOARD REPORTS, GSTR-1 EXPORT & AUDIT LOGS (PROFIT STRICTLY OWNER-ONLY!)
  // =========================================================================
  app.get('/api/reports/dashboard', requireAuth, async (c) => {
    const role = c.get('user').role;
    const stats = await computeDashboardStats(role);
    return c.json({ stats });
  });

  app.get('/api/reports/gstr1', requireAuth, requireOwner, async (c) => {
    const month = c.req.query('month') ?? new Date().toISOString().slice(0, 7); // YYYY-MM
    const rows = await db
      .select({
        invoice: schema.invoices,
        customerName: schema.customers.name,
        customerGstin: schema.customers.gstin,
      })
      .from(schema.invoices)
      .innerJoin(schema.customers, eq(schema.invoices.customerId, schema.customers.id))
      .where(and(eq(schema.invoices.isGstInvoice, 1)))
      .orderBy(desc(schema.invoices.billedAt));

    const filtered = rows.filter((r) => r.invoice.paymentStatus !== 'VOID' && r.invoice.billedAt.startsWith(month));
    return c.json({
      month,
      records: filtered.map((r) => ({
        invoiceNo: r.invoice.invoiceNo,
        date: r.invoice.billedAt.slice(0, 10),
        customerName: r.customerName,
        customerGstin: r.customerGstin || 'B2C',
        placeOfSupply: r.invoice.placeOfSupply,
        taxablePaise: r.invoice.taxableTotalPaise,
        cgstPaise: r.invoice.cgstPaise,
        sgstPaise: r.invoice.sgstPaise,
        igstPaise: r.invoice.igstPaise,
        grandTotalPaise: r.invoice.grandTotalPaise,
      })),
    });
  });

  app.get('/api/audit-logs', requireAuth, requireOwner, async (c) => {
    const logs = await db.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt)).limit(100);
    return c.json({ logs });
  });

  return app;
}
