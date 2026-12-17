import { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import {
  createBaseApp,
  startServer,
  port,
  env,
  withSpan,
  faultMiddleware,
  callJson,
  getFaultConfig,
  setFaultConfig,
  log,
} from '@sea-bank/common';

const AUTH_URL = env('AUTH_URL', 'http://localhost:8081');
const ACCOUNT_URL = env('ACCOUNT_URL', 'http://localhost:8082');
const TRANSFER_URL = env('TRANSFER_URL', 'http://localhost:8083');
const CRYPTO_URL = env('CRYPTO_URL', 'http://localhost:8084');

const DOWNSTREAM: Record<string, string> = {
  auth: AUTH_URL,
  account: ACCOUNT_URL,
  transfer: TRANSFER_URL,
  crypto: CRYPTO_URL,
};

// Forward the demo per-request handler-latency header (x-svc-latency-ms) to a downstream
// service so ITS latency histogram — not just the gateway — reflects the injected delay.
const svcLatency = (req: Request): Record<string, string> => {
  const v = req.header('x-svc-latency-ms');
  return v ? { 'x-svc-latency-ms': v } : {};
};

interface Session {
  customerId: string;
  name: string;
}

const app = createBaseApp();
app.use(cors());

// Friendly landing page: this is a JSON API for the SEA Bank iOS app, not a website.
// Hitting `/` in a browser now lists what's available instead of "Cannot GET /".
app.get('/', (_req, res) => {
  res.json({
    service: 'sea-bank-demo api-gateway',
    note: 'JSON API for the SEA Bank React Native iOS app — there is no web UI. Run the app in the iOS Simulator.',
    health: ['/healthz', '/readyz'],
    api: [
      'POST /api/login',
      'GET  /api/dashboard        (Bearer token)',
      'GET  /api/accounts/:id/balance      (Bearer token)',
      'GET  /api/accounts/:id/transactions (Bearer token)',
      'GET  /api/transfers        (Bearer token)',
      'POST /api/transfers        (Bearer token)',
      'POST /api/crypto/register',
      'GET  /api/crypto/market    (Bearer token)',
      'GET  /api/crypto/portfolio (Bearer token)',
      'GET  /api/crypto/activity  (Bearer token)',
      'POST /api/crypto/deposits  (Bearer token)',
      'POST /api/crypto/orders    (Bearer token)',
      'GET|POST|DELETE /api/admin/fault',
    ],
    demoUsers: ['demo/demo', 'alice/password', 'bob/password'],
  });
});

// --- Admin fault routes are registered BEFORE the gateway fault middleware so a
//     100% error injection can never lock you out of clearing it. ---
app.post('/api/admin/fault', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const target = String((req.query.service ?? body.service ?? 'all') as string);
  const results: Record<string, unknown> = {};
  const entries = target === 'all' ? Object.entries(DOWNSTREAM) : Object.entries(DOWNSTREAM).filter(([k]) => k === target);
  await Promise.all(
    entries.map(async ([name, url]) => {
      try {
        results[name] = await callJson(`${url}/admin/fault`, { method: 'POST', body });
      } catch (e) {
        results[name] = { error: (e as Error).message };
      }
    }),
  );
  if (target === 'all' || target === 'gateway') {
    results.gateway = setFaultConfig({
      latencyMs: body.latencyMs !== undefined ? Number(body.latencyMs) : undefined,
      errorRate: body.errorRate !== undefined ? Number(body.errorRate) : undefined,
    });
  }
  log.warn('fault config broadcast', { target });
  res.json(results);
});

app.get('/api/admin/fault', async (_req, res) => {
  const results: Record<string, unknown> = { gateway: getFaultConfig() };
  await Promise.all(
    Object.entries(DOWNSTREAM).map(async ([name, url]) => {
      try {
        results[name] = await callJson(`${url}/admin/fault`);
      } catch (e) {
        results[name] = { error: (e as Error).message };
      }
    }),
  );
  res.json(results);
});

app.delete('/api/admin/fault', async (_req, res) => {
  const results: Record<string, unknown> = { gateway: setFaultConfig({ latencyMs: 0, errorRate: 0 }) };
  await Promise.all(
    Object.entries(DOWNSTREAM).map(async ([name, url]) => {
      try {
        results[name] = await callJson(`${url}/admin/fault`, { method: 'DELETE' });
      } catch (e) {
        results[name] = { error: (e as Error).message };
      }
    }),
  );
  res.json(results);
});

// Gateway-level injected faults apply to the app-facing /api routes below.
app.use('/api', faultMiddleware());

const statusOf = (e: unknown): number | undefined => (e as { status?: number }).status;

interface CryptoUser {
  customerId: string;
  name: string;
}

/** Customers who signed up in the crypto brand log back in with any password, like the personas. */
async function cryptoLogin(username: string): Promise<unknown | null> {
  try {
    const u = await callJson<CryptoUser>(`${CRYPTO_URL}/users/by-username/${encodeURIComponent(username)}`);
    const issued = await callJson<Record<string, unknown>>(`${AUTH_URL}/issue`, {
      method: 'POST',
      body: { customerId: u.customerId, name: u.name },
    });
    return { ...issued, segment: 'crypto_new' };
  } catch (e) {
    if (statusOf(e) === 404) return null;
    throw e;
  }
}

app.post('/api/login', async (req, res, next) => {
  try {
    const out = await callJson(`${AUTH_URL}/login`, { method: 'POST', body: req.body, headers: svcLatency(req) });
    res.json(out);
  } catch (e) {
    if (statusOf(e) === 401) {
      try {
        const username = String((req.body ?? {}).username ?? '').trim().toLowerCase();
        const crypto = username ? await cryptoLogin(username) : null;
        if (crypto) {
          res.json(crypto);
          return;
        }
      } catch (e2) {
        next(e2);
        return;
      }
      res.status(401).json({ error: 'invalid_credentials' });
      return;
    }
    next(e);
  }
});

// Crypto brand sign-up: create the customer (with KYC) in crypto-service, then sign them in.
app.post('/api/crypto/register', async (req, res, next) => {
  try {
    const reg = await callJson<CryptoUser & Record<string, unknown>>(`${CRYPTO_URL}/register`, {
      ...cryptoFaults,
      method: 'POST',
      body: req.body,
      headers: cryptoDemoHeaders(req),
    });
    const issued = await callJson<Record<string, unknown>>(`${AUTH_URL}/issue`, {
      method: 'POST',
      body: { customerId: reg.customerId, name: reg.name },
    });
    res.status(201).json({ ...reg, ...issued, segment: 'crypto_new' });
  } catch (e) {
    cryptoError(e, res, next);
  }
});

async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = req.header('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) {
    res.status(401).json({ error: 'missing_token' });
    return;
  }
  try {
    const session = await callJson<Session>(`${AUTH_URL}/session`, { headers: { authorization: auth } });
    (req as Request & { session?: Session }).session = session;
    next();
  } catch {
    res.status(401).json({ error: 'invalid_token' });
  }
}

const sessionOf = (req: Request): Session => (req as Request & { session: Session }).session;

app.get('/api/dashboard', requireAuth, async (req, res, next) => {
  const { customerId, name } = sessionOf(req);
  try {
    const out = await withSpan('gateway.dashboard', { customer_id: customerId }, async () => {
      const [accountsRes, transfersRes] = await Promise.all([
        callJson<{ accounts: unknown[] }>(`${ACCOUNT_URL}/accounts?customerId=${encodeURIComponent(customerId)}`),
        callJson<{ transfers: unknown[] }>(`${TRANSFER_URL}/transfers?customerId=${encodeURIComponent(customerId)}`),
      ]);
      return { name, customerId, accounts: accountsRes.accounts, transfers: transfersRes.transfers };
    });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

app.get('/api/accounts', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${ACCOUNT_URL}/accounts?customerId=${encodeURIComponent(sessionOf(req).customerId)}`));
  } catch (e) {
    next(e);
  }
});

app.get('/api/accounts/:id/transactions', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${ACCOUNT_URL}/accounts/${encodeURIComponent(req.params.id)}/transactions`));
  } catch (e) {
    next(e);
  }
});

app.get('/api/accounts/:id/balance', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${ACCOUNT_URL}/accounts/${encodeURIComponent(req.params.id)}/balance`, { headers: svcLatency(req) }));
  } catch (e) {
    next(e);
  }
});

app.get('/api/transfers', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${TRANSFER_URL}/transfers?customerId=${encodeURIComponent(sessionOf(req).customerId)}`));
  } catch (e) {
    next(e);
  }
});

app.post('/api/transfers', requireAuth, async (req, res, next) => {
  try {
    const out = await callJson(`${TRANSFER_URL}/transfers`, {
      method: 'POST',
      body: { ...(req.body ?? {}), customerId: sessionOf(req).customerId },
    });
    res.status(202).json(out);
  } catch (e) {
    next(e);
  }
});

// --- Crypto brand ---------------------------------------------------------------
// Errors from crypto-service (400 invalid input, 403 KYC, 404, 409 insufficient funds, 502
// downstream failure) are passed through with their own status and error code, without the
// internal URL. Anything else (e.g. crypto-service unreachable) goes to the default handler.
function cryptoError(e: unknown, res: Response, next: NextFunction): void {
  const status = statusOf(e);
  if (status && status >= 400 && status !== 500) {
    if (status >= 500) log.error('crypto downstream failure', { status, error: (e as Error).message });
    const m = /"error":"([^"]+)"/.exec((e as Error).message);
    res.status(status).json({ error: m ? m[1] : 'crypto_request_failed' });
    return;
  }
  next(e);
}

const forCustomer = (req: Request) => `customerId=${encodeURIComponent(sessionOf(req).customerId)}`;

// Unlike the bank routes, crypto calls let crypto-service apply its own injected faults, so
// `fault-inject.sh error 0.5 crypto` fails deposits and trades and the Business Journey
// shows the conversion drop. (With target `all` the gateway's own fault applies as well.)
const cryptoFaults = { injectFaults: true } as const;

// Demo headers crypto-service acts on: forced KYC outcome and milestone partial failures.
const cryptoDemoHeaders = (req: Request): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const h of ['x-kyc-outcome', 'x-milestone-fault']) {
    const v = req.header(h);
    if (v) out[h] = v;
  }
  return out;
};

app.get('/api/crypto/market', requireAuth, async (_req, res, next) => {
  try {
    res.json(await callJson(`${CRYPTO_URL}/market`, cryptoFaults));
  } catch (e) {
    cryptoError(e, res, next);
  }
});

app.get('/api/crypto/portfolio', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${CRYPTO_URL}/portfolio?${forCustomer(req)}`, { ...cryptoFaults, headers: svcLatency(req) }));
  } catch (e) {
    cryptoError(e, res, next);
  }
});

app.get('/api/crypto/activity', requireAuth, async (req, res, next) => {
  try {
    res.json(await callJson(`${CRYPTO_URL}/activity?${forCustomer(req)}`, cryptoFaults));
  } catch (e) {
    cryptoError(e, res, next);
  }
});

app.post('/api/crypto/deposits', requireAuth, async (req, res, next) => {
  try {
    const out = await callJson(`${CRYPTO_URL}/deposits`, {
      ...cryptoFaults,
      method: 'POST',
      body: { ...(req.body ?? {}), customerId: sessionOf(req).customerId },
      headers: { ...svcLatency(req), ...cryptoDemoHeaders(req) },
    });
    res.status(201).json(out);
  } catch (e) {
    cryptoError(e, res, next);
  }
});

app.post('/api/crypto/orders', requireAuth, async (req, res, next) => {
  try {
    const out = await callJson(`${CRYPTO_URL}/orders`, {
      ...cryptoFaults,
      method: 'POST',
      body: { ...(req.body ?? {}), customerId: sessionOf(req).customerId },
      headers: { ...svcLatency(req), ...cryptoDemoHeaders(req) },
    });
    res.status(201).json(out);
  } catch (e) {
    cryptoError(e, res, next);
  }
});

startServer(app, port(8080));
