// Simulated market data. Prices are a deterministic function of wall-clock time (two
// slow sine waves around a base price), so every pod, the load generator and the app
// agree on a price without a price feed or shared state. Synthetic numbers only.

export const ASSETS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'USDC'] as const;
export type Asset = (typeof ASSETS)[number];
/** Cash balance the exchange holds for each customer, funded by fiat deposits. */
export const CASH = 'USD';

interface Spec {
  name: string;
  base: number;
  /** Swing of the slow wave, as a fraction of the base price. */
  amp: number;
  periodSec: number;
  phase: number;
}

const SPECS: Record<Asset, Spec> = {
  BTC: { name: 'Bitcoin', base: 97250, amp: 0.035, periodSec: 6 * 3600, phase: 0 },
  ETH: { name: 'Ethereum', base: 3640, amp: 0.05, periodSec: 5 * 3600, phase: 1.1 },
  SOL: { name: 'Solana', base: 212, amp: 0.08, periodSec: 4 * 3600, phase: 2.3 },
  XRP: { name: 'XRP', base: 2.35, amp: 0.07, periodSec: 7 * 3600, phase: 0.7 },
  DOGE: { name: 'Dogecoin', base: 0.39, amp: 0.1, periodSec: 3 * 3600, phase: 4.2 },
  USDC: { name: 'USD Coin', base: 1, amp: 0, periodSec: 3600, phase: 0 },
};

export function isAsset(s: string): s is Asset {
  return (ASSETS as readonly string[]).includes(s);
}

export function priceAt(asset: Asset, atMs: number): number {
  const s = SPECS[asset];
  if (s.amp === 0) return s.base;
  const t = atMs / 1000;
  const slow = s.amp * Math.sin((2 * Math.PI * t) / s.periodSec + s.phase);
  const fast = (s.amp / 6) * Math.sin((2 * Math.PI * t) / 97 + s.phase * 3);
  const p = s.base * (1 + slow + fast);
  return p >= 10 ? Math.round(p * 100) / 100 : Math.round(p * 10000) / 10000;
}

export function price(asset: Asset): number {
  return priceAt(asset, Date.now());
}

export interface Quote {
  asset: Asset;
  name: string;
  priceUsd: number;
  change24hPct: number;
}

export function quotes(): Quote[] {
  const now = Date.now();
  return ASSETS.map((asset) => {
    const p = priceAt(asset, now);
    const prev = priceAt(asset, now - 86_400_000);
    return {
      asset,
      name: SPECS[asset].name,
      priceUsd: p,
      change24hPct: Math.round(((p / prev - 1) * 100) * 100) / 100,
    };
  });
}
