// Presentation data for the crypto brand: asset glyphs/colours, formatters and the
// picker options for sign-up and deposits. Prices and balances come from crypto-service.

export const UP = '#22C55E';
export const DOWN = '#EF4444';
export const ERROR_TEXT = '#F87171';

export const ASSET_META: Record<string, {name: string; glyph: string; color: string}> = {
  USD: {name: 'US Dollar (cash)', glyph: '$', color: '#64748B'},
  BTC: {name: 'Bitcoin', glyph: '₿', color: '#F7931A'},
  ETH: {name: 'Ethereum', glyph: 'Ξ', color: '#627EEA'},
  SOL: {name: 'Solana', glyph: '◎', color: '#14B8A6'},
  XRP: {name: 'XRP', glyph: '✕', color: '#94A3B8'},
  DOGE: {name: 'Dogecoin', glyph: 'Ð', color: '#C2A633'},
  USDC: {name: 'USD Coin', glyph: '¢', color: '#2775CA'},
};

export const meta = (asset: string) => ASSET_META[asset] ?? {name: asset, glyph: asset[0] ?? '?', color: '#64748B'};

/** Coins that can be traded (cash is not). */
export const TRADABLE = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'USDC'];

export const COUNTRIES = [
  {id: 'SG', label: 'Singapore'},
  {id: 'MY', label: 'Malaysia'},
  {id: 'TH', label: 'Thailand'},
  {id: 'ID', label: 'Indonesia'},
  {id: 'PH', label: 'Philippines'},
  {id: 'VN', label: 'Vietnam'},
];

/** "How did you hear about us?" — becomes the `crypto.signup.channel` journey filter. */
export const CHANNELS = [
  {id: 'organic', label: 'App store / search'},
  {id: 'referral', label: 'A friend'},
  {id: 'paid_social', label: 'Social media ad'},
  {id: 'influencer', label: 'Influencer'},
];

export const DEPOSIT_METHODS = [
  {id: 'bank_transfer', label: 'Bank transfer', glyph: '⇄', fiat: true},
  {id: 'paynow', label: 'PayNow', glyph: '⌗', fiat: true},
  {id: 'card', label: 'Card', glyph: '▭', fiat: true},
  {id: 'crypto_transfer', label: 'Crypto transfer', glyph: '₿', fiat: false},
];

export function formatUsd(n: number): string {
  const digits = Math.abs(n) >= 1 || n === 0 ? 2 : 4;
  return `$${n.toLocaleString(undefined, {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
}

export function formatQty(n: number, asset: string): string {
  if (asset === 'USD') return formatUsd(n);
  const digits = n >= 1000 ? 2 : n >= 1 ? 4 : 8;
  return `${n.toLocaleString(undefined, {maximumFractionDigits: digits})} ${asset}`;
}

export function formatPct(n: number): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}
