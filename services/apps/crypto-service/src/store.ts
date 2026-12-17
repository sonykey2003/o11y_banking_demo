// Crypto wallet data tier on the shared bankdb MySQL instance.
//
// The service creates and seeds its own tables at startup (CREATE TABLE IF NOT EXISTS +
// INSERT IGNORE), so it also works on a MySQL volume initialised before the crypto
// brand existed; init.sql only runs on an empty volume.
//
// "First" deposit/trade detection happens under a row lock on the customer, so two
// concurrent deposits can't both claim to be the first one.
import { pool, query, withTx, sleep, log } from '@sea-bank/common';
import { CASH, type Asset } from './market';

type PoolConnection = Parameters<Parameters<typeof withTx>[0]>[0];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS crypto_users (
    customer_id      VARCHAR(16)  NOT NULL PRIMARY KEY,
    username         VARCHAR(32)  NOT NULL,
    name             VARCHAR(64)  NOT NULL,
    country          CHAR(2)      NOT NULL,
    channel          VARCHAR(24)  NOT NULL,
    kyc_status       ENUM('PENDING','VERIFIED','REJECTED') NOT NULL DEFAULT 'PENDING',
    created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    first_deposit_at TIMESTAMP(3) NULL,
    first_trade_at   TIMESTAMP(3) NULL,
    UNIQUE KEY uq_crypto_users_username (username)
  )`,
  `CREATE TABLE IF NOT EXISTS crypto_balances (
    customer_id VARCHAR(16)   NOT NULL,
    asset       VARCHAR(8)    NOT NULL,
    amount      DECIMAL(28,8) NOT NULL DEFAULT 0,
    PRIMARY KEY (customer_id, asset)
  )`,
  `CREATE TABLE IF NOT EXISTS crypto_deposits (
    id          VARCHAR(24)   NOT NULL PRIMARY KEY,
    customer_id VARCHAR(16)   NOT NULL,
    asset       VARCHAR(8)    NOT NULL,
    amount      DECIMAL(28,8) NOT NULL,
    amount_usd  DECIMAL(15,2) NOT NULL,
    method      VARCHAR(24)   NOT NULL,
    created_at  TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX idx_crypto_deposits_customer (customer_id)
  )`,
  `CREATE TABLE IF NOT EXISTS crypto_orders (
    id           VARCHAR(24)   NOT NULL PRIMARY KEY,
    customer_id  VARCHAR(16)   NOT NULL,
    side         ENUM('BUY','SELL') NOT NULL,
    asset        VARCHAR(8)    NOT NULL,
    quantity     DECIMAL(28,8) NOT NULL,
    price_usd    DECIMAL(18,8) NOT NULL,
    notional_usd DECIMAL(15,2) NOT NULL,
    fee_usd      DECIMAL(15,2) NOT NULL,
    status       VARCHAR(12)   NOT NULL,
    created_at   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX idx_crypto_orders_customer (customer_id)
  )`,
];

// Existing bank customers (auth-service users.ts) already hold crypto. Their first
// deposit and first trade are long done, so they never produce onboarding milestones.
const SEED_USERS: [string, string, string, string][] = [
  ['CUST-0001', 'demo', 'Demo User', 'SG'],
  ['CUST-0002', 'alice', 'Alice Tan', 'SG'],
  ['CUST-0003', 'bob', 'Bob Lim', 'SG'],
  ['CUST-0004', 'sarah', 'Sarah Wong', 'SG'],
  ['CUST-0005', 'raj', 'Raj Kumar', 'MY'],
  ['CUST-0006', 'mei', 'Mei Ling Chen', 'SG'],
  ['CUST-0007', 'ken', 'Ken Nakamura', 'SG'],
  ['CUST-0008', 'nur', 'Nur Aisyah', 'ID'],
];

const SEED_BALANCES: Record<string, Partial<Record<Asset | typeof CASH, number>>> = {
  'CUST-0001': { USD: 5000, BTC: 0.25, ETH: 2, SOL: 15 },
  'CUST-0002': { USD: 1200, BTC: 0.05, ETH: 0.8 },
  'CUST-0003': { USD: 300, BTC: 0.12, DOGE: 5000 },
  'CUST-0004': { USD: 45, BTC: 0.0015, DOGE: 800 },
  'CUST-0005': { USD: 2500, BTC: 0.08, ETH: 1.5, SOL: 22 },
  'CUST-0006': { USD: 6000, BTC: 0.15, ETH: 2.2 },
  'CUST-0007': { USD: 85000, BTC: 3.4, ETH: 42, SOL: 600 },
  'CUST-0008': { USD: 15000, BTC: 0.6, USDC: 20000, XRP: 5000 },
};

export async function ensureSchema(): Promise<void> {
  // MySQL can still be starting when the pod comes up; retry for about a minute.
  for (let attempt = 1; ; attempt++) {
    try {
      for (const ddl of SCHEMA) await pool.query(ddl);
      break;
    } catch (e) {
      if (attempt >= 30) throw e;
      log.warn('crypto schema not ready, retrying', { attempt, error: (e as Error).message });
      await sleep(2000);
    }
  }
  for (const [id, username, name, country] of SEED_USERS) {
    await query(
      `INSERT IGNORE INTO crypto_users
         (customer_id, username, name, country, channel, kyc_status, created_at, first_deposit_at, first_trade_at)
       VALUES (?, ?, ?, ?, 'bank_customer', 'VERIFIED', NOW(3) - INTERVAL 200 DAY, NOW(3) - INTERVAL 199 DAY, NOW(3) - INTERVAL 198 DAY)`,
      [id, username, name, country],
    );
    for (const [asset, amount] of Object.entries(SEED_BALANCES[id] ?? {})) {
      await query('INSERT IGNORE INTO crypto_balances (customer_id, asset, amount) VALUES (?, ?, ?)', [id, asset, amount]);
    }
  }
}

export interface CryptoUser {
  customerId: string;
  username: string;
  name: string;
  country: string;
  channel: string;
  kycStatus: string;
  createdAt: string;
  firstDepositAt: string | null;
  firstTradeAt: string | null;
}

interface UserRow {
  /** Only selected by lockUser(): seconds since sign-up, computed by MySQL so it does not
   *  depend on the Node process timezone. */
  age_sec?: number;
  customer_id: string;
  username: string;
  name: string;
  country: string;
  channel: string;
  kyc_status: string;
  created_at: Date;
  first_deposit_at: Date | null;
  first_trade_at: Date | null;
}

const toUser = (r: UserRow): CryptoUser => ({
  customerId: r.customer_id,
  username: r.username,
  name: r.name,
  country: r.country,
  channel: r.channel,
  kycStatus: r.kyc_status,
  createdAt: new Date(r.created_at).toISOString(),
  firstDepositAt: r.first_deposit_at ? new Date(r.first_deposit_at).toISOString() : null,
  firstTradeAt: r.first_trade_at ? new Date(r.first_trade_at).toISOString() : null,
});

const USER_COLS = 'customer_id, username, name, country, channel, kyc_status, created_at, first_deposit_at, first_trade_at';

const newId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0')}`;

export async function getUser(customerId: string): Promise<CryptoUser | undefined> {
  const rows = await query<UserRow>(`SELECT ${USER_COLS} FROM crypto_users WHERE customer_id = ? LIMIT 1`, [customerId]);
  return rows[0] ? toUser(rows[0]) : undefined;
}

export async function findByUsername(username: string): Promise<CryptoUser | undefined> {
  const rows = await query<UserRow>(`SELECT ${USER_COLS} FROM crypto_users WHERE username = ? LIMIT 1`, [username]);
  return rows[0] ? toUser(rows[0]) : undefined;
}

export async function createUser(u: { username: string; name: string; country: string; channel: string }): Promise<string> {
  const customerId = newId('CRY');
  try {
    await query('INSERT INTO crypto_users (customer_id, username, name, country, channel) VALUES (?, ?, ?, ?, ?)', [
      customerId,
      u.username,
      u.name,
      u.country,
      u.channel,
    ]);
  } catch (e) {
    if ((e as { code?: string }).code === 'ER_DUP_ENTRY') throw Object.assign(new Error('username_taken'), { status: 409 });
    throw e;
  }
  return customerId;
}

export async function setKycStatus(customerId: string, status: 'VERIFIED' | 'REJECTED'): Promise<void> {
  await query('UPDATE crypto_users SET kyc_status = ? WHERE customer_id = ?', [status, customerId]);
}

export async function balances(customerId: string): Promise<Record<string, number>> {
  const rows = await query<{ asset: string; amount: number }>(
    'SELECT asset, amount FROM crypto_balances WHERE customer_id = ? AND amount > 0 ORDER BY asset',
    [customerId],
  );
  return Object.fromEntries(rows.map((r) => [r.asset, Number(r.amount)]));
}

/** Lock the customer row for the rest of the transaction; returns it, or throws 404. */
async function lockUser(conn: PoolConnection, customerId: string): Promise<UserRow> {
  const [rows] = await conn.query(
    `SELECT ${USER_COLS}, TIMESTAMPDIFF(SECOND, created_at, NOW(3)) AS age_sec FROM crypto_users WHERE customer_id = ? FOR UPDATE`,
    [customerId],
  );
  const row = (rows as UserRow[])[0];
  if (!row) throw Object.assign(new Error('no_crypto_account'), { status: 404 });
  return row;
}

async function addBalance(conn: PoolConnection, customerId: string, asset: string, delta: number): Promise<number> {
  const [rows] = await conn.query('SELECT amount FROM crypto_balances WHERE customer_id = ? AND asset = ? FOR UPDATE', [
    customerId,
    asset,
  ]);
  const current = Number((rows as { amount: number }[])[0]?.amount ?? 0);
  const next = Math.round((current + delta) * 1e8) / 1e8;
  if (next < 0) throw Object.assign(new Error('insufficient_funds'), { status: 409 });
  await conn.query(
    'INSERT INTO crypto_balances (customer_id, asset, amount) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE amount = VALUES(amount)',
    [customerId, asset, next],
  );
  return next;
}

/** Outcome of a deposit or trade, including whether it was the customer's first one. */
export interface Milestone {
  first: boolean;
  /** Seconds from sign-up to this event; drives the "time to first ..." KPI. */
  secondsSinceSignup: number;
  channel: string;
  country: string;
}

const milestone = (u: UserRow, first: boolean): Milestone => ({
  first,
  secondsSinceSignup: Math.max(0, Number(u.age_sec ?? 0)),
  channel: u.channel,
  country: u.country,
});

export async function deposit(d: {
  customerId: string;
  asset: string;
  amount: number;
  amountUsd: number;
  method: string;
}): Promise<{ id: string; balance: number; milestone: Milestone }> {
  return withTx(async (conn) => {
    const u = await lockUser(conn, d.customerId);
    if (u.kyc_status !== 'VERIFIED') throw Object.assign(new Error('kyc_not_verified'), { status: 403 });
    const first = u.first_deposit_at === null;
    const id = newId('DEP');
    await conn.query(
      'INSERT INTO crypto_deposits (id, customer_id, asset, amount, amount_usd, method) VALUES (?, ?, ?, ?, ?, ?)',
      [id, d.customerId, d.asset, d.amount, d.amountUsd, d.method],
    );
    const balance = await addBalance(conn, d.customerId, d.asset, d.amount);
    if (first) await conn.query('UPDATE crypto_users SET first_deposit_at = NOW(3) WHERE customer_id = ?', [d.customerId]);
    return { id, balance, milestone: milestone(u, first) };
  });
}

export async function trade(t: {
  customerId: string;
  side: 'BUY' | 'SELL';
  asset: Asset;
  notionalUsd: number;
  priceUsd: number;
  feeRate: number;
}): Promise<{ id: string; quantity: number; feeUsd: number; milestone: Milestone }> {
  return withTx(async (conn) => {
    const u = await lockUser(conn, t.customerId);
    const first = u.first_trade_at === null;
    const quantity = Math.round((t.notionalUsd / t.priceUsd) * 1e8) / 1e8;
    const feeUsd = Math.round(t.notionalUsd * t.feeRate * 100) / 100;
    if (t.side === 'BUY') {
      await addBalance(conn, t.customerId, CASH, -(t.notionalUsd + feeUsd));
      await addBalance(conn, t.customerId, t.asset, quantity);
    } else {
      await addBalance(conn, t.customerId, t.asset, -quantity);
      await addBalance(conn, t.customerId, CASH, t.notionalUsd - feeUsd);
    }
    const id = newId('ORD');
    await conn.query(
      `INSERT INTO crypto_orders (id, customer_id, side, asset, quantity, price_usd, notional_usd, fee_usd, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'FILLED')`,
      [id, t.customerId, t.side, t.asset, quantity, t.priceUsd, t.notionalUsd, feeUsd],
    );
    if (first) await conn.query('UPDATE crypto_users SET first_trade_at = NOW(3) WHERE customer_id = ?', [t.customerId]);
    return { id, quantity, feeUsd, milestone: milestone(u, first) };
  });
}

export interface ActivityItem {
  id: string;
  kind: 'DEPOSIT' | 'BUY' | 'SELL';
  asset: string;
  quantity: number;
  amountUsd: number;
  detail: string;
  createdAt: string;
}

export async function activity(customerId: string, limit = 20): Promise<ActivityItem[]> {
  const deps = await query<{ id: string; asset: string; amount: number; amount_usd: number; method: string; created_at: Date }>(
    'SELECT id, asset, amount, amount_usd, method, created_at FROM crypto_deposits WHERE customer_id = ? ORDER BY created_at DESC LIMIT ?',
    [customerId, limit],
  );
  const ords = await query<{ id: string; side: 'BUY' | 'SELL'; asset: string; quantity: number; price_usd: number; notional_usd: number; created_at: Date }>(
    'SELECT id, side, asset, quantity, price_usd, notional_usd, created_at FROM crypto_orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT ?',
    [customerId, limit],
  );
  const items: ActivityItem[] = [
    ...deps.map((d) => ({
      id: d.id,
      kind: 'DEPOSIT' as const,
      asset: d.asset,
      quantity: Number(d.amount),
      amountUsd: Number(d.amount_usd),
      detail: d.method,
      createdAt: new Date(d.created_at).toISOString(),
    })),
    ...ords.map((o) => ({
      id: o.id,
      kind: o.side,
      asset: o.asset,
      quantity: Number(o.quantity),
      amountUsd: Number(o.notional_usd),
      detail: `@ ${Number(o.price_usd)}`,
      createdAt: new Date(o.created_at).toISOString(),
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}
