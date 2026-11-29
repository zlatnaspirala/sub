import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MongoClient, type Collection, type Db } from 'mongodb';
import type {
  AdminOrderSummary,
  AdminUserAction,
  AdminUserSummary,
  BillingItemId,
  PlanTier,
} from '../types/protocol.ts';

export interface StoredUserDoc {
  id: string;
  email: string;
  emailLower: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  tokenVersion: number;
  hostKey: string;
  defaultSessionId?: string;
  emailVerified?: boolean;
  emailCodeSalt?: string | null;
  emailCodeHash?: string | null;
  emailCodeExpiresAt?: number | null;
  emailCodeAttempts?: number;
  emailCodeSentAt?: number | null;
  proActive: boolean;
  proExpiresAt: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  packSecondsRemaining: number;
  packBytesRemaining: number;
  dailyDate: string;
  dailySecondsUsed: number;
  monthlyMonth: string;
  monthlyBytesUsed: number;
  createdAt: number;
  updatedAt: number;
}

export interface BillingOrderDoc {
  orderId: string;
  userId: string;
  itemId: BillingItemId;
  amountCents: number;
  currency: string;
  provider: 'stripe' | 'sandbox';
  status: 'paid' | 'refunded';
  createdAt: number;
}

export interface PublicAccountProfile {
  id: string;
  email: string;
  displayName: string;
  hostKey: string;
  defaultSessionId: string;
  emailVerified: boolean;
  planTier: PlanTier;
  proActive: boolean;
  proExpiresAt: number | null;
  packSecondsRemaining: number;
  packBytesRemaining: number;
  dailyRemainingSec: number;
  dailyLimitSec: number;
  freeSessionLimitSec: number;
  freeMaxFps: number;
  monthlyBytesUsed: number;
  monthlyBytesCap: number;
  lockedFeatures: string[];
  createdAt: number;
}

export interface BillingCatalogEntry {
  id: BillingItemId;
  name: string;
  kind: 'subscription' | 'pack';
  priceUsd: number;
  amountCents: number;
  intervalLabel: string;
  summary: string;
  addSeconds: number;
  addBytes: number;
  stripePriceEnvKey: string;
}

export const FREE_LOCKED_FEATURES = [
  'audio',
  'webcam',
  'monitor',
  'admintask_kill',
  'timers',
  'autoclicker',
  'funny',
  'pranks',
  'recording',
  'pin',
] as const;

export const BILLING_CATALOG: Record<BillingItemId, BillingCatalogEntry> = {
  pro_monthly: {
    id: 'pro_monthly',
    name: 'Pro Monthly',
    kind: 'subscription',
    priceUsd: 9,
    amountCents: 900,
    intervalLabel: 'per month',
    summary: 'Unlimited relay time, 60 FPS, multi-viewer, 100 GB/mo fair-use, all 10 Studio tools unlocked',
    addSeconds: 0,
    addBytes: 0,
    stripePriceEnvKey: 'STRIPE_PRICE_PRO_MONTHLY',
  },
  pack_10h: {
    id: 'pack_10h',
    name: 'Starter Top-Up Pack',
    kind: 'pack',
    priceUsd: 5,
    amountCents: 500,
    intervalLabel: 'one-time',
    summary: '+10 Cloud Relay Hours & +20 GB Bandwidth credits · unlocks all Pro features while active',
    addSeconds: 10 * 3600,
    addBytes: 20 * 1024 * 1024 * 1024,
    stripePriceEnvKey: 'STRIPE_PRICE_PACK_10H',
  },
  pack_40h: {
    id: 'pack_40h',
    name: 'Power Top-Up Pack',
    kind: 'pack',
    priceUsd: 15,
    amountCents: 1500,
    intervalLabel: 'one-time',
    summary: '+40 Cloud Relay Hours & +80 GB Bandwidth credits · unlocks all Pro features while active',
    addSeconds: 40 * 3600,
    addBytes: 80 * 1024 * 1024 * 1024,
    stripePriceEnvKey: 'STRIPE_PRICE_PACK_40H',
  },
};

function readPositiveIntEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getRelayPlanConfig() {
  const freeSessionLimitSec = readPositiveIntEnv('FREE_SESSION_LIMIT_SEC', 900);
  const freeDailyLimitSec = readPositiveIntEnv('FREE_DAILY_LIMIT_SEC', 1800);
  const freeMaxFps = Math.max(2, Math.min(30, readPositiveIntEnv('FREE_MAX_FPS', 12)));
  const proMonthlyGbCap = readPositiveIntEnv('PRO_MONTHLY_GB_CAP', 100);
  return {
    freeSessionLimitSec,
    freeDailyLimitSec,
    freeMaxFps,
    proMonthlyBytesCap: proMonthlyGbCap * 1024 * 1024 * 1024,
  };
}

function utcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function utcMonthKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

function generateHostKey(): string {
  return `sub_hk_${crypto.randomBytes(16).toString('hex')}`;
}

const SESSION_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function generateDefaultSessionId(): string {
  let suffix = '';
  for (let i = 0; i < 8; i += 1) {
    suffix += SESSION_ALPHABET[crypto.randomInt(0, SESSION_ALPHABET.length)];
  }
  return `sub-${suffix}`;
}

export function normalizeSessionName(
  raw: unknown,
): { ok: true; sessionId: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Session name must be text.' };
  }
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '');
  if (clean.length < 2 || clean.length > 48) {
    return {
      ok: false,
      error: 'Session name must be 2–48 characters using letters, numbers, - or _.',
    };
  }
  return { ok: true, sessionId: clean };
}

function isValidStoredSessionId(val: unknown): val is string {
  return typeof val === 'string' && /^[a-z0-9-_]{2,48}$/.test(val);
}

function hashPassword(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

const EMAIL_CODE_TTL_MS = 15 * 60 * 1000;
const EMAIL_CODE_RESEND_COOLDOWN_MS = 45 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;

function generateEmailCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

function hashEmailCode(code: string, saltHex: string): string {
  return crypto.createHmac('sha256', saltHex).update(code).digest('hex');
}

function verifyEmailCodeHash(code: string, saltHex: string, expectedHashHex: string): boolean {
  const candidate = Buffer.from(hashEmailCode(code, saltHex), 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function verifyPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, saltHex, 64);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface AdminCredentialDoc {
  key: 'admin_credential';
  passSalt: string;
  passHash: string;
  tokenVersion: number;
  claimedAt: number;
  updatedAt: number;
}

interface StandaloneFileSnapshot {
  users: StoredUserDoc[];
  orders: BillingOrderDoc[];
  adminCredential?: AdminCredentialDoc | null;
}

export class StandaloneAccountStore {
  private readonly sessionSecret: string;
  private readonly tokenTtlMs: number;
  private readonly dbName: string;
  private readonly usersCollectionName: string;
  private readonly ordersCollectionName: string;
  private readonly settingsCollectionName: string;
  private readonly localFilePath: string;

  private client: MongoClient | null = null;
  private db: Db | null = null;
  private usersCol: Collection<StoredUserDoc> | null = null;
  private ordersCol: Collection<BillingOrderDoc> | null = null;
  private settingsCol: Collection<AdminCredentialDoc> | null = null;
  private backend: 'mongodb' | 'standalone-file' = 'standalone-file';
  private envAdminTokenVersion = 1;
  private localCache: StandaloneFileSnapshot = { users: [], orders: [], adminCredential: null };

  constructor() {
    this.sessionSecret =
      process.env.AUTH_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
    const ttlHours = readPositiveIntEnv('AUTH_TOKEN_TTL_HOURS', 168);
    this.tokenTtlMs = ttlHours * 3600 * 1000;
    this.dbName = process.env.MONGODB_DB_NAME?.trim() || 'sub_standalone';
    this.usersCollectionName = process.env.MONGODB_USERS_COLLECTION?.trim() || 'users';
    this.ordersCollectionName = process.env.MONGODB_BILLING_COLLECTION?.trim() || 'billing_orders';
    this.settingsCollectionName = process.env.MONGODB_SETTINGS_COLLECTION?.trim() || 'settings';

    const dataDirRaw = process.env.LOCAL_DATA_DIR?.trim() || 'data';
    const baseDir = path.resolve(process.cwd(), dataDirRaw);
    this.localFilePath = path.join(baseDir, 'sub-standalone-db.json');
  }

  async init(): Promise<void> {
    const mongoUri = process.env.MONGODB_URI?.trim();
    if (mongoUri) {
      try {
        const client = new MongoClient(mongoUri, {
          serverSelectionTimeoutMS: 8000,
          connectTimeoutMS: 8000,
        });
        await client.connect();
        await client.db(this.dbName).command({ ping: 1 });
        const db = client.db(this.dbName);
        const usersCol = db.collection<StoredUserDoc>(this.usersCollectionName);
        const ordersCol = db.collection<BillingOrderDoc>(this.ordersCollectionName);
        const settingsCol = db.collection<AdminCredentialDoc>(this.settingsCollectionName);
        await usersCol.createIndex({ emailLower: 1 }, { unique: true });
        await usersCol.createIndex({ id: 1 }, { unique: true });
        await usersCol.createIndex({ hostKey: 1 }, { unique: true });
        await ordersCol.createIndex({ orderId: 1 }, { unique: true });
        await ordersCol.createIndex({ userId: 1, createdAt: -1 });
        await settingsCol.createIndex({ key: 1 }, { unique: true });

        this.client = client;
        this.db = db;
        this.usersCol = usersCol;
        this.ordersCol = ordersCol;
        this.settingsCol = settingsCol;
        this.backend = 'mongodb';
        console.log(
          `[sub account] Connected to standalone MongoDB (${this.dbName}.${this.usersCollectionName})`,
        );
        return;
      } catch (err) {
        console.warn(
          `[sub account] MongoDB unavailable (${err instanceof Error ? err.message : 'connection failed'}). Using standalone local store (${this.localFilePath}).`,
        );
      }
    }

    this.loadLocalSnapshot();
    this.backend = 'standalone-file';
  }

  getStorageInfo(): { storageBackend: 'mongodb' | 'standalone-file'; dbName: string } {
    return {
      storageBackend: this.backend,
      dbName: this.dbName,
    };
  }

  private loadLocalSnapshot(): void {
    try {
      const dir = path.dirname(this.localFilePath);
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(this.localFilePath)) {
        const raw = fs.readFileSync(this.localFilePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StandaloneFileSnapshot>;
        this.localCache = {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          orders: Array.isArray(parsed.orders) ? parsed.orders : [],
          adminCredential: parsed.adminCredential ?? null,
        };
      } else {
        this.persistLocalSnapshot();
      }
    } catch {
      this.localCache = { users: [], orders: [], adminCredential: null };
    }
  }

  private persistLocalSnapshot(): void {
    try {
      const dir = path.dirname(this.localFilePath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.localFilePath, JSON.stringify(this.localCache, null, 2), 'utf8');
    } catch {
      // Ignore write error in read-only env
    }
  }

  private normalizeDailyAndMonthly(user: StoredUserDoc): StoredUserDoc {
    const today = utcDayKey();
    const month = utcMonthKey();
    let changed = false;
    const copy = { ...user };
    if (copy.dailyDate !== today) {
      copy.dailyDate = today;
      copy.dailySecondsUsed = 0;
      changed = true;
    }
    if (copy.monthlyMonth !== month) {
      copy.monthlyMonth = month;
      copy.monthlyBytesUsed = 0;
      changed = true;
    }
    if (copy.proActive && copy.proExpiresAt !== null && Date.now() > copy.proExpiresAt) {
      copy.proActive = false;
      changed = true;
    }
    if (changed) {
      copy.updatedAt = Date.now();
    }
    return copy;
  }

  resolveEffectiveTier(rawUser: StoredUserDoc): PlanTier {
    const user = this.normalizeDailyAndMonthly(rawUser);
    if (user.proActive) return 'pro';
    if (user.packSecondsRemaining > 0 && user.packBytesRemaining > 0) return 'pack';
    return 'free';
  }

  toPublicProfile(rawUser: StoredUserDoc): PublicAccountProfile {
    const cfg = getRelayPlanConfig();
    const user = this.normalizeDailyAndMonthly(rawUser);
    const tier = this.resolveEffectiveTier(user);
    const dailyRemainingSec = Math.max(0, cfg.freeDailyLimitSec - user.dailySecondsUsed);

    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      hostKey: user.hostKey,
      defaultSessionId: isValidStoredSessionId(user.defaultSessionId)
        ? user.defaultSessionId
        : generateDefaultSessionId(),
      emailVerified: user.emailVerified !== false,
      planTier: tier,
      proActive: user.proActive,
      proExpiresAt: user.proExpiresAt,
      packSecondsRemaining: user.packSecondsRemaining,
      packBytesRemaining: user.packBytesRemaining,
      dailyRemainingSec,
      dailyLimitSec: cfg.freeDailyLimitSec,
      freeSessionLimitSec: cfg.freeSessionLimitSec,
      freeMaxFps: cfg.freeMaxFps,
      monthlyBytesUsed: user.monthlyBytesUsed,
      monthlyBytesCap: cfg.proMonthlyBytesCap,
      lockedFeatures: tier === 'free' ? [...FREE_LOCKED_FEATURES] : [],
      createdAt: user.createdAt,
    };
  }

  signAuthToken(user: StoredUserDoc): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'SUB1' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: user.id,
        ver: user.tokenVersion,
        exp: Date.now() + this.tokenTtlMs,
      }),
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  async verifyAuthToken(token: unknown): Promise<StoredUserDoc | null> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 1024) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    let decoded: { sub?: unknown; ver?: unknown; exp?: unknown };
    try {
      decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: unknown;
        ver?: unknown;
        exp?: unknown;
      };
    } catch {
      return null;
    }

    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.ver !== 'number' ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp
    ) {
      return null;
    }

    const user = await this.findById(decoded.sub);
    if (!user || user.tokenVersion !== decoded.ver) return null;
    return this.normalizeDailyAndMonthly(user);
  }

  private async ensureDefaultSessionId(user: StoredUserDoc): Promise<StoredUserDoc> {
    if (isValidStoredSessionId(user.defaultSessionId)) {
      return user;
    }
    const generated = generateDefaultSessionId();
    const now = Date.now();
    if (this.usersCol) {
      await this.usersCol.updateOne(
        { id: user.id },
        { $set: { defaultSessionId: generated, updatedAt: now } },
      );
    } else {
      const local = this.localCache.users.find((u) => u.id === user.id);
      if (local) {
        local.defaultSessionId = generated;
        local.updatedAt = now;
        this.persistLocalSnapshot();
      }
    }
    return { ...user, defaultSessionId: generated, updatedAt: now };
  }

  async findById(id: string): Promise<StoredUserDoc | null> {
    if (typeof id !== 'string' || !id) return null;
    if (this.usersCol) {
      const doc = await this.usersCol.findOne({ id });
      if (!doc) return null;
      return this.ensureDefaultSessionId(this.normalizeDailyAndMonthly(doc));
    }
    const found = this.localCache.users.find((u) => u.id === id);
    if (!found) return null;
    return this.ensureDefaultSessionId(this.normalizeDailyAndMonthly(found));
  }

  async findByEmail(email: string): Promise<StoredUserDoc | null> {
    if (typeof email !== 'string') return null;
    const emailLower = email.trim().toLowerCase();
    if (!emailLower) return null;
    if (this.usersCol) {
      const doc = await this.usersCol.findOne({ emailLower });
      return doc ? this.normalizeDailyAndMonthly(doc) : null;
    }
    const found = this.localCache.users.find((u) => u.emailLower === emailLower);
    return found ? this.normalizeDailyAndMonthly(found) : null;
  }

  async findByHostKey(hostKey: unknown): Promise<StoredUserDoc | null> {
    if (typeof hostKey !== 'string' || !hostKey.startsWith('sub_hk_')) return null;
    const trimmed = hostKey.trim();
    if (this.usersCol) {
      const doc = await this.usersCol.findOne({ hostKey: trimmed });
      return doc ? this.normalizeDailyAndMonthly(doc) : null;
    }
    const found = this.localCache.users.find((u) => u.hostKey === trimmed);
    return found ? this.normalizeDailyAndMonthly(found) : null;
  }

  async registerUser(
    rawEmail: unknown,
    rawPassword: unknown,
    rawDisplayName: unknown,
    options?: { requireEmailVerification?: boolean },
  ): Promise<
    | { ok: true; user: StoredUserDoc; token: string; verificationCode: string | null }
    | { ok: false; error: string }
  > {
    if (typeof rawEmail !== 'string' || typeof rawPassword !== 'string') {
      return { ok: false, error: 'Email and password must be strings.' };
    }
    const email = rawEmail.trim();
    const emailLower = email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower) || emailLower.length > 160) {
      return { ok: false, error: 'Enter a valid email address.' };
    }
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      return { ok: false, error: 'Password must be between 8 and 128 characters.' };
    }
    const displayName =
      typeof rawDisplayName === 'string' && rawDisplayName.trim()
        ? rawDisplayName.trim().slice(0, 64)
        : email.split('@')[0].slice(0, 40);

    const existing = await this.findByEmail(emailLower);
    if (existing) {
      return { ok: false, error: 'An account with this email already exists.' };
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const requireVerification = Boolean(options?.requireEmailVerification);
    let verificationCode: string | null = null;
    let emailCodeSalt: string | null = null;
    let emailCodeHash: string | null = null;
    let emailCodeExpiresAt: number | null = null;
    let emailCodeSentAt: number | null = null;

    if (requireVerification) {
      verificationCode = generateEmailCode();
      emailCodeSalt = crypto.randomBytes(16).toString('hex');
      emailCodeHash = hashEmailCode(verificationCode, emailCodeSalt);
      emailCodeExpiresAt = now + EMAIL_CODE_TTL_MS;
      emailCodeSentAt = now;
    }

    const doc: StoredUserDoc = {
      id: crypto.randomUUID(),
      email,
      emailLower,
      displayName,
      passwordSalt: salt,
      passwordHash: hashPassword(rawPassword, salt),
      tokenVersion: 1,
      hostKey: generateHostKey(),
      defaultSessionId: generateDefaultSessionId(),
      emailVerified: !requireVerification,
      emailCodeSalt,
      emailCodeHash,
      emailCodeExpiresAt,
      emailCodeAttempts: 0,
      emailCodeSentAt,
      proActive: false,
      proExpiresAt: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      packSecondsRemaining: 0,
      packBytesRemaining: 0,
      dailyDate: utcDayKey(now),
      dailySecondsUsed: 0,
      monthlyMonth: utcMonthKey(now),
      monthlyBytesUsed: 0,
      createdAt: now,
      updatedAt: now,
    };

    if (this.usersCol) {
      await this.usersCol.insertOne(doc);
    } else {
      this.localCache.users.push(doc);
      this.persistLocalSnapshot();
    }

    return { ok: true, user: doc, token: this.signAuthToken(doc), verificationCode };
  }

  async issueEmailVerificationCode(
    userId: string,
  ): Promise<
    | { ok: true; user: StoredUserDoc; code: string; expiresMinutes: number }
    | { ok: false; status: number; error: string }
  > {
    const user = await this.findById(userId);
    if (!user) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    if (user.emailVerified !== false) {
      return { ok: false, status: 400, error: 'Email address is already verified.' };
    }
    const now = Date.now();
    if (user.emailCodeSentAt && now - user.emailCodeSentAt < EMAIL_CODE_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((EMAIL_CODE_RESEND_COOLDOWN_MS - (now - user.emailCodeSentAt)) / 1000);
      return {
        ok: false,
        status: 429,
        error: `Please wait ${waitSec}s before requesting another confirmation code.`,
      };
    }

    const code = generateEmailCode();
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashEmailCode(code, salt);
    const expiresAt = now + EMAIL_CODE_TTL_MS;

    if (this.usersCol) {
      await this.usersCol.updateOne(
        { id: userId },
        {
          $set: {
            emailCodeSalt: salt,
            emailCodeHash: hash,
            emailCodeExpiresAt: expiresAt,
            emailCodeAttempts: 0,
            emailCodeSentAt: now,
            updatedAt: now,
          },
        },
      );
    } else {
      const u = this.localCache.users.find((item) => item.id === userId);
      if (u) {
        u.emailCodeSalt = salt;
        u.emailCodeHash = hash;
        u.emailCodeExpiresAt = expiresAt;
        u.emailCodeAttempts = 0;
        u.emailCodeSentAt = now;
        u.updatedAt = now;
        this.persistLocalSnapshot();
      }
    }

    const updated = await this.findById(userId);
    if (!updated) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    return {
      ok: true,
      user: updated,
      code,
      expiresMinutes: Math.round(EMAIL_CODE_TTL_MS / 60000),
    };
  }

  async verifyEmailCode(
    userId: string,
    rawCode: unknown,
  ): Promise<{ ok: true; user: StoredUserDoc } | { ok: false; status: number; error: string }> {
    if (typeof rawCode !== 'string') {
      return { ok: false, status: 400, error: 'Enter the 6-digit confirmation code.' };
    }
    const cleanCode = rawCode.trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, status: 400, error: 'Confirmation code must be exactly 6 digits.' };
    }

    const user = await this.findById(userId);
    if (!user) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    if (user.emailVerified !== false) {
      return { ok: true, user };
    }
    if (!user.emailCodeSalt || !user.emailCodeHash || !user.emailCodeExpiresAt) {
      return { ok: false, status: 400, error: 'No active verification code. Click Resend Code.' };
    }

    const now = Date.now();
    if (now > user.emailCodeExpiresAt) {
      return { ok: false, status: 400, error: 'Confirmation code expired. Request a new code.' };
    }

    const attempts = user.emailCodeAttempts ?? 0;
    if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      return {
        ok: false,
        status: 429,
        error: 'Too many invalid attempts. Request a new confirmation code.',
      };
    }

    const matches = verifyEmailCodeHash(cleanCode, user.emailCodeSalt, user.emailCodeHash);
    if (!matches) {
      const nextAttempts = attempts + 1;
      const exhausted = nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS;
      if (this.usersCol) {
        await this.usersCol.updateOne(
          { id: userId },
          {
            $set: {
              emailCodeAttempts: nextAttempts,
              ...(exhausted ? { emailCodeHash: null, emailCodeSalt: null, emailCodeExpiresAt: null } : {}),
              updatedAt: now,
            },
          },
        );
      } else {
        const u = this.localCache.users.find((item) => item.id === userId);
        if (u) {
          u.emailCodeAttempts = nextAttempts;
          if (exhausted) {
            u.emailCodeHash = null;
            u.emailCodeSalt = null;
            u.emailCodeExpiresAt = null;
          }
          u.updatedAt = now;
          this.persistLocalSnapshot();
        }
      }
      return {
        ok: false,
        status: exhausted ? 429 : 400,
        error: exhausted
          ? 'Too many incorrect attempts. Request a new confirmation code.'
          : `Incorrect code (${EMAIL_CODE_MAX_ATTEMPTS - nextAttempts} attempts remaining).`,
      };
    }

    if (this.usersCol) {
      await this.usersCol.updateOne(
        { id: userId },
        {
          $set: {
            emailVerified: true,
            emailCodeSalt: null,
            emailCodeHash: null,
            emailCodeExpiresAt: null,
            emailCodeAttempts: 0,
            updatedAt: now,
          },
        },
      );
    } else {
      const u = this.localCache.users.find((item) => item.id === userId);
      if (u) {
        u.emailVerified = true;
        u.emailCodeSalt = null;
        u.emailCodeHash = null;
        u.emailCodeExpiresAt = null;
        u.emailCodeAttempts = 0;
        u.updatedAt = now;
        this.persistLocalSnapshot();
      }
    }

    const updated = await this.findById(userId);
    if (!updated) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    return { ok: true, user: updated };
  }

  async loginUser(
    rawEmail: unknown,
    rawPassword: unknown,
  ): Promise<{ ok: true; user: StoredUserDoc; token: string } | { ok: false; error: string }> {
    if (typeof rawEmail !== 'string' || typeof rawPassword !== 'string') {
      return { ok: false, error: 'Email and password are required.' };
    }
    const found = await this.findByEmail(rawEmail);
    if (!found || !verifyPassword(rawPassword, found.passwordSalt, found.passwordHash)) {
      return { ok: false, error: 'Invalid email or password.' };
    }
    const user = await this.ensureDefaultSessionId(found);
    return { ok: true, user, token: this.signAuthToken(user) };
  }

  async updateDefaultSessionId(
    userId: string,
    rawSessionId: unknown,
  ): Promise<
    | { ok: true; user: StoredUserDoc; sessionId: string }
    | { ok: false; status: number; error: string }
  > {
    const parsed = normalizeSessionName(rawSessionId);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error };
    }
    const existing = await this.findById(userId);
    if (!existing) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    if (existing.defaultSessionId === parsed.sessionId) {
      return { ok: true, user: existing, sessionId: parsed.sessionId };
    }
    const now = Date.now();
    if (this.usersCol) {
      await this.usersCol.updateOne(
        { id: userId },
        { $set: { defaultSessionId: parsed.sessionId, updatedAt: now } },
      );
      const updated = await this.findById(userId);
      if (!updated) {
        return { ok: false, status: 404, error: 'Account not found.' };
      }
      return { ok: true, user: updated, sessionId: parsed.sessionId };
    }
    const u = this.localCache.users.find((item) => item.id === userId);
    if (!u) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    u.defaultSessionId = parsed.sessionId;
    u.updatedAt = now;
    this.persistLocalSnapshot();
    return {
      ok: true,
      user: this.normalizeDailyAndMonthly(u),
      sessionId: parsed.sessionId,
    };
  }

  async revokeTokens(userId: string): Promise<void> {
    const now = Date.now();
    if (this.usersCol) {
      await this.usersCol.updateOne({ id: userId }, { $inc: { tokenVersion: 1 }, $set: { updatedAt: now } });
      return;
    }
    const u = this.localCache.users.find((item) => item.id === userId);
    if (u) {
      u.tokenVersion += 1;
      u.updatedAt = now;
      this.persistLocalSnapshot();
    }
  }

  async rotateHostKey(userId: string): Promise<StoredUserDoc | null> {
    const nextKey = generateHostKey();
    const now = Date.now();
    if (this.usersCol) {
      await this.usersCol.updateOne({ id: userId }, { $set: { hostKey: nextKey, updatedAt: now } });
      return this.findById(userId);
    }
    const u = this.localCache.users.find((item) => item.id === userId);
    if (!u) return null;
    u.hostKey = nextKey;
    u.updatedAt = now;
    this.persistLocalSnapshot();
    return this.normalizeDailyAndMonthly(u);
  }

  async listOrdersForUser(userId: string): Promise<BillingOrderDoc[]> {
    if (this.ordersCol) {
      return this.ordersCol.find({ userId }).sort({ createdAt: -1 }).limit(20).toArray();
    }
    return this.localCache.orders
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20);
  }

  async applyBillingOrder(params: {
    orderId: string;
    userId: string;
    itemId: BillingItemId;
    provider: 'stripe' | 'sandbox';
    amountCents?: number | null;
    currency?: string | null;
    stripeCustomerId?: string | null;
    stripeSubscriptionId?: string | null;
    proPeriodEndMs?: number | null;
  }): Promise<{ applied: boolean; user: StoredUserDoc | null }> {
    const entry = BILLING_CATALOG[params.itemId];
    if (!entry) return { applied: false, user: null };

    const now = Date.now();
    const resolvedAmountCents =
      typeof params.amountCents === 'number' && Number.isFinite(params.amountCents) && params.amountCents >= 0
        ? Math.round(params.amountCents)
        : entry.amountCents;
    const resolvedCurrency =
      typeof params.currency === 'string' && params.currency.trim()
        ? params.currency.trim().toLowerCase()
        : 'usd';

    const orderDoc: BillingOrderDoc = {
      orderId: params.orderId,
      userId: params.userId,
      itemId: params.itemId,
      amountCents: resolvedAmountCents,
      currency: resolvedCurrency,
      provider: params.provider,
      status: 'paid',
      createdAt: now,
    };

    if (this.ordersCol && this.usersCol) {
      const existing = await this.ordersCol.findOne({ orderId: params.orderId });
      if (existing) {
        return { applied: false, user: await this.findById(params.userId) };
      }
      try {
        await this.ordersCol.insertOne(orderDoc);
      } catch {
        return { applied: false, user: await this.findById(params.userId) };
      }
      if (entry.kind === 'subscription') {
        await this.usersCol.updateOne(
          { id: params.userId },
          {
            $set: {
              proActive: true,
              proExpiresAt: params.proPeriodEndMs ?? now + 32 * 86400 * 1000,
              ...(params.stripeCustomerId ? { stripeCustomerId: params.stripeCustomerId } : {}),
              ...(params.stripeSubscriptionId
                ? { stripeSubscriptionId: params.stripeSubscriptionId }
                : {}),
              updatedAt: now,
            },
          },
        );
      } else {
        await this.usersCol.updateOne(
          { id: params.userId },
          {
            $inc: {
              packSecondsRemaining: entry.addSeconds,
              packBytesRemaining: entry.addBytes,
            },
            $set: { updatedAt: now },
          },
        );
      }
      return { applied: true, user: await this.findById(params.userId) };
    }

    if (this.localCache.orders.some((o) => o.orderId === params.orderId)) {
      return { applied: false, user: await this.findById(params.userId) };
    }
    const user = this.localCache.users.find((u) => u.id === params.userId);
    if (!user) return { applied: false, user: null };

    this.localCache.orders.push(orderDoc);
    if (entry.kind === 'subscription') {
      user.proActive = true;
      user.proExpiresAt = params.proPeriodEndMs ?? now + 32 * 86400 * 1000;
      if (params.stripeCustomerId) user.stripeCustomerId = params.stripeCustomerId;
      if (params.stripeSubscriptionId) user.stripeSubscriptionId = params.stripeSubscriptionId;
    } else {
      user.packSecondsRemaining += entry.addSeconds;
      user.packBytesRemaining += entry.addBytes;
    }
    user.updatedAt = now;
    this.persistLocalSnapshot();
    return { applied: true, user: this.normalizeDailyAndMonthly(user) };
  }

  async deactivateProSubscription(stripeSubscriptionId: string): Promise<void> {
    if (!stripeSubscriptionId) return;
    const now = Date.now();
    if (this.usersCol) {
      await this.usersCol.updateMany(
        { stripeSubscriptionId },
        { $set: { proActive: false, proExpiresAt: null, updatedAt: now } },
      );
      return;
    }
    let changed = false;
    for (const u of this.localCache.users) {
      if (u.stripeSubscriptionId === stripeSubscriptionId) {
        u.proActive = false;
        u.proExpiresAt = null;
        u.updatedAt = now;
        changed = true;
      }
    }
    if (changed) this.persistLocalSnapshot();
  }

  async recordRelayUsage(
    userId: string,
    deltaSeconds: number,
    deltaBytes: number,
    mode: 'free' | 'pack' | 'pro',
  ): Promise<StoredUserDoc | null> {
    if (!userId || (deltaSeconds <= 0 && deltaBytes <= 0)) return this.findById(userId);
    const existing = await this.findById(userId);
    if (!existing) return null;

    const today = utcDayKey();
    const month = utcMonthKey();
    const now = Date.now();
    const nextDailySec =
      existing.dailyDate === today
        ? existing.dailySecondsUsed + (mode === 'free' ? deltaSeconds : 0)
        : mode === 'free'
          ? deltaSeconds
          : 0;
    const nextMonthlyBytes =
      existing.monthlyMonth === month ? existing.monthlyBytesUsed + deltaBytes : deltaBytes;
    const nextPackSeconds =
      mode === 'pack' ? Math.max(0, existing.packSecondsRemaining - deltaSeconds) : existing.packSecondsRemaining;
    const nextPackBytes =
      mode === 'pack' ? Math.max(0, existing.packBytesRemaining - deltaBytes) : existing.packBytesRemaining;

    if (this.usersCol) {
      await this.usersCol.updateOne(
        { id: userId },
        {
          $set: {
            dailyDate: today,
            dailySecondsUsed: nextDailySec,
            monthlyMonth: month,
            monthlyBytesUsed: nextMonthlyBytes,
            packSecondsRemaining: nextPackSeconds,
            packBytesRemaining: nextPackBytes,
            updatedAt: now,
          },
        },
      );
      return this.findById(userId);
    }

    const u = this.localCache.users.find((item) => item.id === userId);
    if (!u) return null;
    u.dailyDate = today;
    u.dailySecondsUsed = nextDailySec;
    u.monthlyMonth = month;
    u.monthlyBytesUsed = nextMonthlyBytes;
    u.packSecondsRemaining = nextPackSeconds;
    u.packBytesRemaining = nextPackBytes;
    u.updatedAt = now;
    this.persistLocalSnapshot();
    return this.normalizeDailyAndMonthly(u);
  }

  private async getStoredAdminCredential(): Promise<AdminCredentialDoc | null> {
    if (this.settingsCol) {
      const doc = await this.settingsCol.findOne({ key: 'admin_credential' });
      return doc ?? null;
    }
    return this.localCache.adminCredential ?? null;
  }

  async getAdminStatus(): Promise<{
    configured: boolean;
    envPasscodeActive: boolean;
    claimed: boolean;
  }> {
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    const envPasscodeActive = envPass.length > 0;
    const stored = await this.getStoredAdminCredential();
    const claimed = Boolean(stored);
    return {
      configured: envPasscodeActive || claimed,
      envPasscodeActive,
      claimed,
    };
  }

  private signAdminToken(tokenVersion: number): string {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'SUBADM1' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: 'admin',
        scope: 'admin',
        ver: tokenVersion,
        exp: Date.now() + Math.min(this.tokenTtlMs, 24 * 3600 * 1000),
      }),
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  async verifyAdminToken(token: unknown): Promise<boolean> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 1024) return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [header, payload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

    let decoded: { sub?: unknown; scope?: unknown; ver?: unknown; exp?: unknown };
    try {
      decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: unknown;
        scope?: unknown;
        ver?: unknown;
        exp?: unknown;
      };
    } catch {
      return false;
    }

    if (
      decoded.sub !== 'admin' ||
      decoded.scope !== 'admin' ||
      typeof decoded.ver !== 'number' ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp
    ) {
      return false;
    }

    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    if (envPass.length > 0) {
      return decoded.ver === this.envAdminTokenVersion;
    }
    const stored = await this.getStoredAdminCredential();
    return Boolean(stored && stored.tokenVersion === decoded.ver);
  }

  async claimAdminPasscode(
    rawPasscode: unknown,
  ): Promise<{ ok: true; token: string } | { ok: false; status: number; error: string }> {
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    if (envPass.length > 0) {
      return {
        ok: false,
        status: 409,
        error: 'ADMIN_PASSCODE environment variable is already configured. Sign in directly.',
      };
    }
    if (typeof rawPasscode !== 'string' || rawPasscode.trim().length < 8 || rawPasscode.length > 128) {
      return {
        ok: false,
        status: 400,
        error: 'Choose an admin passcode between 8 and 128 characters.',
      };
    }
    const passcode = rawPasscode.trim();
    const existing = await this.getStoredAdminCredential();
    if (existing) {
      return {
        ok: false,
        status: 409,
        error: 'Admin passcode has already been claimed. Sign in with the existing passcode.',
      };
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const doc: AdminCredentialDoc = {
      key: 'admin_credential',
      passSalt: salt,
      passHash: hashPassword(passcode, salt),
      tokenVersion: 1,
      claimedAt: now,
      updatedAt: now,
    };

    if (this.settingsCol) {
      try {
        await this.settingsCol.insertOne(doc);
      } catch {
        return {
          ok: false,
          status: 409,
          error: 'Admin passcode has already been claimed.',
        };
      }
    } else {
      if (this.localCache.adminCredential) {
        return {
          ok: false,
          status: 409,
          error: 'Admin passcode has already been claimed.',
        };
      }
      this.localCache.adminCredential = doc;
      this.persistLocalSnapshot();
    }

    return { ok: true, token: this.signAdminToken(doc.tokenVersion) };
  }

  async loginAdmin(
    rawPasscode: unknown,
  ): Promise<{ ok: true; token: string } | { ok: false; status: number; error: string }> {
    if (typeof rawPasscode !== 'string' || !rawPasscode.trim()) {
      return { ok: false, status: 400, error: 'Admin passcode is required.' };
    }
    const candidate = rawPasscode.trim();
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    if (envPass.length > 0) {
      const a = crypto.createHash('sha256').update(candidate).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      if (!crypto.timingSafeEqual(a, b)) {
        return { ok: false, status: 401, error: 'Invalid admin passcode.' };
      }
      return { ok: true, token: this.signAdminToken(this.envAdminTokenVersion) };
    }

    const stored = await this.getStoredAdminCredential();
    if (!stored) {
      return {
        ok: false,
        status: 412,
        error: 'Admin passcode is not initialized yet. Claim the first-run setup first.',
      };
    }
    if (!verifyPassword(candidate, stored.passSalt, stored.passHash)) {
      return { ok: false, status: 401, error: 'Invalid admin passcode.' };
    }
    return { ok: true, token: this.signAdminToken(stored.tokenVersion) };
  }

  async revokeAdminTokens(): Promise<void> {
    const envPass = process.env.ADMIN_PASSCODE?.trim() || '';
    if (envPass.length > 0) {
      this.envAdminTokenVersion += 1;
    }
    const now = Date.now();
    if (this.settingsCol) {
      await this.settingsCol.updateOne(
        { key: 'admin_credential' },
        { $inc: { tokenVersion: 1 }, $set: { updatedAt: now } },
      );
      return;
    }
    if (this.localCache.adminCredential) {
      this.localCache.adminCredential.tokenVersion += 1;
      this.localCache.adminCredential.updatedAt = now;
      this.persistLocalSnapshot();
    }
  }

  async getAdminAccountsAndOrdersSnapshot(): Promise<{
    totalUsers: number;
    proUsers: number;
    packUsers: number;
    freeUsers: number;
    totalOrders: number;
    totalRevenueCents: number;
    totalMonthlyBytesUsed: number;
    users: AdminUserSummary[];
    recentOrders: AdminOrderSummary[];
  }> {
    const cfg = getRelayPlanConfig();
    const rawUsers = this.usersCol
      ? await this.usersCol.find({}).sort({ createdAt: -1 }).limit(300).toArray()
      : [...this.localCache.users].sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);

    const rawOrders = this.ordersCol
      ? await this.ordersCol.find({}).sort({ createdAt: -1 }).limit(300).toArray()
      : [...this.localCache.orders].sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);

    const emailById = new Map<string, string>();
    const orderStatsByUser = new Map<string, { count: number; cents: number }>();
    let totalRevenueCents = 0;

    for (const o of rawOrders) {
      if (o.status === 'paid') {
        totalRevenueCents += o.amountCents;
      }
      const prev = orderStatsByUser.get(o.userId) ?? { count: 0, cents: 0 };
      prev.count += 1;
      if (o.status === 'paid') prev.cents += o.amountCents;
      orderStatsByUser.set(o.userId, prev);
    }

    let proUsers = 0;
    let packUsers = 0;
    let freeUsers = 0;
    let totalMonthlyBytesUsed = 0;

    const users: AdminUserSummary[] = rawUsers.map((raw) => {
      const u = this.normalizeDailyAndMonthly(raw);
      emailById.set(u.id, u.email);
      const tier = this.resolveEffectiveTier(u);
      if (tier === 'pro') proUsers += 1;
      else if (tier === 'pack') packUsers += 1;
      else freeUsers += 1;
      totalMonthlyBytesUsed += u.monthlyBytesUsed;
      const stats = orderStatsByUser.get(u.id) ?? { count: 0, cents: 0 };

      return {
        id: u.id,
        email: u.email,
        emailVerified: u.emailVerified !== false,
        displayName: u.displayName,
        planTier: tier,
        proActive: u.proActive,
        proExpiresAt: u.proExpiresAt,
        packSecondsRemaining: u.packSecondsRemaining,
        packBytesRemaining: u.packBytesRemaining,
        dailySecondsUsed: u.dailySecondsUsed,
        dailyLimitSec: cfg.freeDailyLimitSec,
        monthlyBytesUsed: u.monthlyBytesUsed,
        ordersCount: stats.count,
        totalSpentCents: stats.cents,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      };
    });

    const recentOrders: AdminOrderSummary[] = rawOrders.slice(0, 100).map((o) => ({
      orderId: o.orderId,
      userId: o.userId,
      userEmail: emailById.get(o.userId) ?? o.userId,
      itemId: o.itemId,
      amountCents: o.amountCents,
      currency: o.currency,
      provider: o.provider,
      status: o.status,
      createdAt: o.createdAt,
    }));

    return {
      totalUsers: users.length,
      proUsers,
      packUsers,
      freeUsers,
      totalOrders: rawOrders.length,
      totalRevenueCents,
      totalMonthlyBytesUsed,
      users,
      recentOrders,
    };
  }

  async adminUpdateUser(
    userId: string,
    action: AdminUserAction,
  ): Promise<{ ok: true; user: StoredUserDoc; detail: string } | { ok: false; error: string }> {
    const existing = await this.findById(userId);
    if (!existing) {
      return { ok: false, error: 'User account not found.' };
    }
    const now = Date.now();
    let detail = '';

    if (action === 'grant_pro') {
      const expiresAt = now + 30 * 86400 * 1000;
      if (this.usersCol) {
        await this.usersCol.updateOne(
          { id: userId },
          { $set: { proActive: true, proExpiresAt: expiresAt, updatedAt: now } },
        );
      } else {
        const u = this.localCache.users.find((x) => x.id === userId);
        if (u) {
          u.proActive = true;
          u.proExpiresAt = expiresAt;
          u.updatedAt = now;
          this.persistLocalSnapshot();
        }
      }
      detail = `Granted 30-day Pro Monthly to ${existing.email}`;
    } else if (action === 'revoke_pro') {
      if (this.usersCol) {
        await this.usersCol.updateOne(
          { id: userId },
          { $set: { proActive: false, proExpiresAt: null, updatedAt: now } },
        );
      } else {
        const u = this.localCache.users.find((x) => x.id === userId);
        if (u) {
          u.proActive = false;
          u.proExpiresAt = null;
          u.updatedAt = now;
          this.persistLocalSnapshot();
        }
      }
      detail = `Revoked Pro subscription for ${existing.email}`;
    } else if (action === 'add_pack_10h') {
      const addSec = BILLING_CATALOG.pack_10h.addSeconds;
      const addBytes = BILLING_CATALOG.pack_10h.addBytes;
      if (this.usersCol) {
        await this.usersCol.updateOne(
          { id: userId },
          {
            $inc: { packSecondsRemaining: addSec, packBytesRemaining: addBytes },
            $set: { updatedAt: now },
          },
        );
      } else {
        const u = this.localCache.users.find((x) => x.id === userId);
        if (u) {
          u.packSecondsRemaining += addSec;
          u.packBytesRemaining += addBytes;
          u.updatedAt = now;
          this.persistLocalSnapshot();
        }
      }
      detail = `Added +10h / +20 GB pack credit to ${existing.email}`;
    } else if (action === 'reset_daily') {
      const today = utcDayKey(now);
      if (this.usersCol) {
        await this.usersCol.updateOne(
          { id: userId },
          { $set: { dailyDate: today, dailySecondsUsed: 0, updatedAt: now } },
        );
      } else {
        const u = this.localCache.users.find((x) => x.id === userId);
        if (u) {
          u.dailyDate = today;
          u.dailySecondsUsed = 0;
          u.updatedAt = now;
          this.persistLocalSnapshot();
        }
      }
      detail = `Reset today's daily quota for ${existing.email}`;
    } else if (action === 'rotate_host_key') {
      const updated = await this.rotateHostKey(userId);
      if (!updated) return { ok: false, error: 'Failed to rotate host key.' };
      return { ok: true, user: updated, detail: `Rotated Host Relay Key for ${existing.email}` };
    } else if (action === 'revoke_sessions') {
      await this.revokeTokens(userId);
      detail = `Revoked all active Bearer tokens for ${existing.email}`;
    } else {
      return { ok: false, error: 'Unsupported admin action.' };
    }

    const updated = await this.findById(userId);
    if (!updated) return { ok: false, error: 'User not found after update.' };
    return { ok: true, user: updated, detail };
  }

  async deleteUserById(
    userId: string,
  ): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
    const existing = await this.findById(userId);
    if (!existing) {
      return { ok: false, error: 'User account not found.' };
    }
    if (this.usersCol && this.ordersCol) {
      await this.usersCol.deleteOne({ id: userId });
      await this.ordersCol.deleteMany({ userId });
    } else {
      this.localCache.users = this.localCache.users.filter((u) => u.id !== userId);
      this.localCache.orders = this.localCache.orders.filter((o) => o.userId !== userId);
      this.persistLocalSnapshot();
    }
    return { ok: true, email: existing.email };
  }

  async deleteUserByEmail(email: string): Promise<{ deleted: boolean; userId: string | null }> {
    const existing = await this.findByEmail(email);
    if (!existing) return { deleted: false, userId: null };
    const res = await this.deleteUserById(existing.id);
    return { deleted: res.ok, userId: existing.id };
  }
}
