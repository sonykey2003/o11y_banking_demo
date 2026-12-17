// crypto-service — the "crypto exchange" brand of the demo: sign-up with KYC, a
// multi-asset wallet, deposits and market orders.
//
// Business Journeys (Splunk Observability Cloud → Business Insights) are built from the
// milestone spans below. Every milestone carries the same correlation tag,
// `crypto.onboarding.id` (the new customer's ID), and nothing else does, so a journey
// instance is exactly one customer's onboarding:
//
//   crypto.register  →  crypto.kyc_verify  →  crypto.deposit.first  →  crypto.trade.first
//
// KPI tags (numeric): crypto.deposit.amount_usd, crypto.trade.notional_usd,
//                     crypto.onboarding.seconds_since_signup
// Filter tags:        crypto.signup.channel, crypto.customer.country, crypto.deposit.method,
//                     crypto.asset, crypto.trade.side, crypto.kyc.status
import { createBaseApp, startServer, port, withSpan, meter, faultMiddleware, sleep, log } from '@sea-bank/common';
import { CASH, isAsset, price, quotes } from './market';
import {
  ensureSchema,
  getUser,
  findByUsername,
  createUser,
  setKycStatus,
  balances,
  deposit,
  trade,
  activity,
} from './store';

const FEE_RATE = 0.001;
const COUNTRIES = ['SG', 'MY', 'TH', 'ID', 'PH', 'VN'];
const CHANNELS = ['organic', 'referral', 'paid_social', 'influencer', 'bank_customer'];
const FIAT_METHODS = ['bank_transfer', 'card', 'paynow'];
const CRYPTO_METHOD = 'crypto_transfer';

const app = createBaseApp();

const registrations = meter.createCounter('crypto_registrations_total', { description: 'Sign-ups by channel and KYC result' });
const deposits = meter.createCounter('crypto_deposits_total', { description: 'Deposits by method and whether it was the first' });
const depositUsd = meter.createHistogram('crypto_deposit_amount_usd', { description: 'Deposit value in USD', unit: 'USD' });
const trades = meter.createCounter('crypto_trades_total', { description: 'Filled orders by side, asset and whether it was the first' });
const tradeUsd = meter.createHistogram('crypto_trade_notional_usd', { description: 'Order notional in USD', unit: 'USD' });

const bad = (msg: string) => Object.assign(new Error(msg), { status: 400 });

// Demo partial failure (header `x-milestone-fault: signup,deposit,trade` or `all`): the milestone
// is recorded, then the downstream call it depends on fails and the request returns 502. The
// Business Journey shows an errored milestone instead of a clean drop-off.
const DOWNSTREAM: Record<string, { span: string; error: string }> = {
  signup: { span: 'crypto.idp_callback', error: 'identity_provider_timeout' },
  deposit: { span: 'crypto.ledger_sync', error: 'ledger_sync_failed' },
  trade: { span: 'crypto.trade_confirm', error: 'trade_confirmation_failed' },
};
async function milestoneFault(req: { header(name: string): string | undefined }, step: keyof typeof DOWNSTREAM): Promise<void> {
  const want = (req.header('x-milestone-fault') ?? '').split(',').map((v) => v.trim());
  if (!want.includes(step) && !want.includes('all')) return;
  const d = DOWNSTREAM[step];
  await withSpan(d.span, { 'demo.injected_fault': step }, async () => {
    await sleep(300 + Math.floor(Math.random() * 900));
    throw Object.assign(new Error(d.error), { status: 502 });
  });
}
/** Case-insensitive match of free text against an allowed list, returning the canonical value. */
const pick = (v: unknown, allowed: string[], fallback: string): string =>
  allowed.find((a) => a.toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? fallback;

app.use(faultMiddleware());

app.get('/market', (_req, res) => {
  res.json({ quotes: quotes(), feeRate: FEE_RATE });
});

// Used by the gateway to let a registered crypto customer log in again (passwordless,
// like the journey-map personas).
app.get('/users/by-username/:username', async (req, res, next) => {
  try {
    const u = await findByUsername(req.params.username.trim().toLowerCase());
    if (!u) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json(u);
  } catch (err) {
    next(err);
  }
});

app.post('/register', async (req, res, next) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const channel = pick(body.channel, CHANNELS, 'organic');
  const country = pick(body.country, COUNTRIES, 'SG');
  // The load generator asks for a rejection on a share of its sign-ups so the journey has
  // a realistic KYC drop-off; people using the app are always verified.
  const forceReject = req.header('x-kyc-outcome') === 'reject';
  try {
    const out = await withSpan(
      'crypto.register',
      { 'crypto.signup.channel': channel, 'crypto.customer.country': country },
      async (span) => {
        const username = String(body.username ?? '').trim().toLowerCase();
        const name = String(body.name ?? '').trim();
        if (!/^[a-z0-9_.]{3,32}$/.test(username)) throw bad('invalid_username');
        if (name.length < 2 || name.length > 64) throw bad('invalid_name');

        const customerId = await createUser({ username, name, country, channel });
        span.setAttributes({ 'crypto.onboarding.id': customerId, 'enduser.id': customerId });

        const kycStatus = await withSpan(
          'crypto.kyc_verify',
          {
            'crypto.onboarding.id': customerId,
            'crypto.signup.channel': channel,
            'crypto.customer.country': country,
          },
          async (kyc) => {
            // Simulated identity-provider round trip.
            await sleep(80 + Math.floor(Math.random() * 220));
            const status = forceReject ? 'REJECTED' : 'VERIFIED';
            await setKycStatus(customerId, status);
            kyc.setAttribute('crypto.kyc.status', status);
            await milestoneFault(req, 'signup');
            return status;
          },
        );
        span.setAttribute('crypto.kyc.status', kycStatus);
        registrations.add(1, { channel, kyc: kycStatus });
        return { customerId, name, username, country, channel, kycStatus };
      },
    );
    log.info('crypto customer registered', {
      'crypto.onboarding.id': out.customerId,
      'crypto.signup.channel': channel,
      'crypto.kyc.status': out.kycStatus,
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

app.get('/portfolio', async (req, res, next) => {
  const customerId = String(req.query.customerId ?? '');
  try {
    const out = await withSpan('crypto.portfolio', { customer_id: customerId }, async () => {
      const user = await getUser(customerId);
      if (!user) throw Object.assign(new Error('no_crypto_account'), { status: 404 });
      const bal = await balances(customerId);
      const holdings = Object.entries(bal).map(([asset, quantity]) => {
        const p = asset === CASH ? 1 : isAsset(asset) ? price(asset) : 0;
        return { asset, quantity, priceUsd: p, valueUsd: Math.round(quantity * p * 100) / 100 };
      });
      holdings.sort((a, b) => b.valueUsd - a.valueUsd);
      const totalUsd = Math.round(holdings.reduce((s, h) => s + h.valueUsd, 0) * 100) / 100;
      return {
        customerId,
        totalUsd,
        cashUsd: bal[CASH] ?? 0,
        holdings,
        onboarding: {
          kycStatus: user.kycStatus,
          registeredAt: user.createdAt,
          firstDepositAt: user.firstDepositAt,
          firstTradeAt: user.firstTradeAt,
        },
      };
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

app.get('/activity', async (req, res, next) => {
  const customerId = String(req.query.customerId ?? '');
  try {
    const items = await withSpan('crypto.activity', { customer_id: customerId }, () => activity(customerId));
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

app.post('/deposits', async (req, res, next) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const customerId = String(body.customerId ?? '');
  const method = pick(body.method, [...FIAT_METHODS, CRYPTO_METHOD], 'bank_transfer');
  // Fiat methods fund the USD cash balance; a crypto transfer brings in a coin.
  const asset = method === CRYPTO_METHOD ? String(body.asset ?? 'BTC').toUpperCase() : CASH;
  try {
    const out = await withSpan(
      'crypto.deposit',
      { customer_id: customerId, 'crypto.deposit.method': method, 'crypto.asset': asset },
      async (span) => {
        const amount = Number(body.amount);
        if (!(amount > 0)) throw bad('invalid_amount');
        if (asset !== CASH && !isAsset(asset)) throw bad('unsupported_asset');
        const amountUsd = Math.round(amount * (isAsset(asset) ? price(asset) : 1) * 100) / 100;
        if (amountUsd < 10 || amountUsd > 1_000_000) throw bad('amount_out_of_range');
        span.setAttribute('crypto.deposit.amount_usd', amountUsd);

        const r = await deposit({ customerId, asset, amount, amountUsd, method });
        span.setAttribute('crypto.deposit.first', r.milestone.first);
        deposits.add(1, { method, first: String(r.milestone.first) });
        depositUsd.record(amountUsd, { method });

        if (r.milestone.first) {
          // Business Journey milestone: registration → first deposit.
          await withSpan(
            'crypto.deposit.first',
            {
              'crypto.onboarding.id': customerId,
              'crypto.deposit.method': method,
              'crypto.asset': asset,
              'crypto.deposit.amount_usd': amountUsd,
              'crypto.signup.channel': r.milestone.channel,
              'crypto.customer.country': r.milestone.country,
              'crypto.onboarding.seconds_since_signup': r.milestone.secondsSinceSignup,
            },
            async () => {
              log.info('first deposit', { 'crypto.onboarding.id': customerId, 'crypto.deposit.amount_usd': amountUsd });
              await milestoneFault(req, 'deposit');
            },
          );
        }
        return { depositId: r.id, asset, amount, amountUsd, balance: r.balance, firstDeposit: r.milestone.first };
      },
    );
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

app.post('/orders', async (req, res, next) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const customerId = String(body.customerId ?? '');
  const side = String(body.side ?? 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  const asset = String(body.asset ?? '').toUpperCase();
  try {
    const out = await withSpan(
      'crypto.trade',
      { customer_id: customerId, 'crypto.trade.side': side, 'crypto.asset': asset },
      async (span) => {
        if (!isAsset(asset)) throw bad('unsupported_asset');
        const notionalUsd = Math.round(Number(body.notionalUsd) * 100) / 100;
        if (!(notionalUsd >= 1)) throw bad('invalid_amount');
        const priceUsd = price(asset);
        span.setAttributes({ 'crypto.trade.notional_usd': notionalUsd, 'crypto.price_usd': priceUsd });

        // Simulated matching-engine hop, so trades have a visible execution step.
        const r = await withSpan('crypto.order_match', { 'crypto.asset': asset, 'crypto.trade.side': side }, async () => {
          await sleep(20 + Math.floor(Math.random() * 60));
          return trade({ customerId, side, asset, notionalUsd, priceUsd, feeRate: FEE_RATE });
        });
        span.setAttribute('crypto.trade.first', r.milestone.first);
        trades.add(1, { side, asset, first: String(r.milestone.first) });
        tradeUsd.record(notionalUsd, { side, asset });

        if (r.milestone.first) {
          // Business Journey milestone: registration → first trade.
          await withSpan(
            'crypto.trade.first',
            {
              'crypto.onboarding.id': customerId,
              'crypto.trade.side': side,
              'crypto.asset': asset,
              'crypto.trade.notional_usd': notionalUsd,
              'crypto.signup.channel': r.milestone.channel,
              'crypto.customer.country': r.milestone.country,
              'crypto.onboarding.seconds_since_signup': r.milestone.secondsSinceSignup,
            },
            async () => {
              log.info('first trade', { 'crypto.onboarding.id': customerId, 'crypto.trade.notional_usd': notionalUsd });
              await milestoneFault(req, 'trade');
            },
          );
        }
        return {
          orderId: r.id,
          side,
          asset,
          quantity: r.quantity,
          priceUsd,
          notionalUsd,
          feeUsd: r.feeUsd,
          status: 'FILLED',
          firstTrade: r.milestone.first,
        };
      },
    );
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

ensureSchema()
  .then(() => startServer(app, port(8084)))
  .catch((e) => {
    log.error('crypto schema bootstrap failed', { error: (e as Error).message });
    process.exit(1);
  });
