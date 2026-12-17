import React, {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, ScrollView, Text, View} from 'react-native';
import {ApiError, api, type CryptoPortfolio, type CryptoQuote} from '../../api/client';
import {useAuth} from '../../state/AuthContext';
import {useTheme} from '../../theme/ThemeContext';
import {useNav} from '../../navigation/NavContext';
import {Card, Chip, Field, PrimaryButton, ScreenHeader, TopBar} from '../../components/ui';
import {DOWN, ERROR_TEXT, TRADABLE, UP, formatPct, formatQty, formatUsd} from '../../data/crypto';
import {telemetry} from '../../telemetry';

type Side = 'BUY' | 'SELL';

/**
 * Market orders sized in USD. RUM milestones: crypto_trade_submit -> crypto_trade_complete
 * (+ crypto_first_trade, the last step of the "registration -> first trade" journey) or
 * crypto_trade_failed. `bank.entry` records where the user came from.
 */
export function TradeScreen() {
  const {brand} = useTheme();
  const {user} = useAuth();
  const {params, back, reset} = useNav();
  const entry = String(params.entry ?? 'tab');
  const [side, setSide] = useState<Side>(params.side === 'SELL' ? 'SELL' : 'BUY');
  const [asset, setAsset] = useState<string>(TRADABLE.includes(String(params.asset)) ? String(params.asset) : 'BTC');
  const [amount, setAmount] = useState('100');
  const [portfolio, setPortfolio] = useState<CryptoPortfolio | null>(null);
  const [quotes, setQuotes] = useState<Record<string, CryptoQuote>>({});
  const [feeRate, setFeeRate] = useState(0.001);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [p, m] = await Promise.all([api.cryptoPortfolio(), api.cryptoMarket()]);
      setPortfolio(p);
      setQuotes(Object.fromEntries(m.quotes.map((q) => [q.asset, q])));
      setFeeRate(m.feeRate);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const q = quotes[asset];
  const price = q?.priceUsd ?? 0;
  const held = portfolio?.holdings.find((h) => h.asset === asset)?.quantity ?? 0;
  // What the user can spend (BUY, fee included) or sell, in USD.
  const availableUsd = side === 'BUY' ? (portfolio?.cashUsd ?? 0) / (1 + feeRate) : held * price;
  const amt = Number(amount);
  const qty = price > 0 && amt > 0 ? amt / price : 0;
  const fee = amt > 0 ? amt * feeRate : 0;

  const setShare = (share: number) => setAmount(String(Math.floor(availableUsd * share * 100) / 100));

  const onSubmit = async () => {
    if (!(amt >= 1)) {
      telemetry.trackEvent('crypto_trade_invalid', {'crypto.trade.invalid_reason': 'amount'});
      Alert.alert('Check amount', 'The minimum order is $1.');
      return;
    }
    if (amt > availableUsd + 0.005) {
      telemetry.trackEvent('crypto_trade_invalid', {'crypto.trade.invalid_reason': 'insufficient_funds'});
      Alert.alert('Not enough funds', side === 'BUY' ? 'Deposit cash first, or lower the amount.' : `You hold ${formatQty(held, asset)}.`);
      return;
    }
    setSubmitting(true);
    const base = {'crypto.trade.side': side, 'crypto.asset': asset, 'crypto.trade.notional_usd': amt, 'bank.entry': entry};
    telemetry.trackEvent('crypto_trade_submit', base);
    try {
      const res = await api.cryptoOrder({side, asset, notionalUsd: amt});
      telemetry.trackEvent('crypto_trade_complete', {...base, 'crypto.order.id': res.orderId, 'crypto.trade.first': res.firstTrade});
      if (res.firstTrade && user) {
        telemetry.trackEvent('crypto_first_trade', {...base, 'crypto.onboarding.id': user.customerId});
      }
      Alert.alert(
        res.firstTrade ? 'Your first trade! 🎉' : 'Order filled',
        `${side === 'BUY' ? 'Bought' : 'Sold'} ${formatQty(res.quantity, asset)} at ${formatUsd(res.priceUsd)}.`,
      );
      if (entry === 'onboarding' || entry === 'portfolio') reset('portfolio');
      else load();
    } catch (e) {
      telemetry.trackEvent('crypto_trade_failed', {...base, 'bank.http.status': e instanceof ApiError ? e.status : 0});
      telemetry.reportError(e);
      Alert.alert('Order failed', (e as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={{flex: 1, backgroundColor: brand.colors.background}}>
      {entry !== 'tab' ? <TopBar title="Trade" onBack={back} /> : null}
      <ScrollView contentContainerStyle={{padding: 20}}>
        {entry === 'tab' ? <ScreenHeader title="Trade" /> : null}
        {error ? <Text style={{color: ERROR_TEXT, marginBottom: 12}}>Could not load: {error}</Text> : null}

        <View style={{flexDirection: 'row', marginBottom: 14}}>
          {(['BUY', 'SELL'] as Side[]).map((s) => {
            const active = s === side;
            const color = s === 'BUY' ? UP : DOWN;
            return (
              <View key={s} style={{flex: 1, marginRight: s === 'BUY' ? 8 : 0}}>
                <SideToggle label={s === 'BUY' ? 'Buy' : 'Sell'} active={active} color={color} onPress={() => setSide(s)} />
              </View>
            );
          })}
        </View>

        <View style={{flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6}}>
          {TRADABLE.map((a) => (
            <Chip key={a} label={a} selected={a === asset} onPress={() => setAsset(a)} />
          ))}
        </View>

        <Card>
          <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end'}}>
            <View>
              <Text style={{color: brand.colors.muted, fontSize: 13}}>{q?.name ?? asset} price</Text>
              <Text style={{color: brand.colors.text, fontSize: 26, fontWeight: '800', marginTop: 4}}>{price ? formatUsd(price) : '—'}</Text>
            </View>
            {q ? (
              <Text style={{color: q.change24hPct >= 0 ? UP : DOWN, fontWeight: '700'}}>{formatPct(q.change24hPct)} 24h</Text>
            ) : null}
          </View>
        </Card>

        <Field label={`Amount (USD) — available ${formatUsd(Math.max(0, availableUsd))}`} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
        <View style={{flexDirection: 'row', flexWrap: 'wrap', marginTop: -6, marginBottom: 8}}>
          {[0.25, 0.5, 1].map((s) => (
            <Chip key={s} label={s === 1 ? 'Max' : `${s * 100}%`} selected={false} onPress={() => setShare(s)} />
          ))}
        </View>

        <Card>
          <Row label={side === 'BUY' ? 'You receive (est.)' : 'You sell (est.)'} value={formatQty(qty, asset)} />
          <Row label={`Fee (${(feeRate * 100).toFixed(1)}%)`} value={formatUsd(fee)} />
          <Row label={side === 'BUY' ? 'Total cost' : 'You receive'} value={formatUsd(side === 'BUY' ? amt + fee : Math.max(0, amt - fee))} />
          <Row label={`${asset} held`} value={formatQty(held, asset)} />
        </Card>

        <PrimaryButton label={`${side === 'BUY' ? 'Buy' : 'Sell'} ${asset}`} onPress={onSubmit} loading={submitting} disabled={!portfolio} />
      </ScrollView>
    </View>
  );
}

function Row({label, value}: {label: string; value: string}) {
  const {brand} = useTheme();
  return (
    <View style={{flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5}}>
      <Text style={{color: brand.colors.muted}}>{label}</Text>
      <Text style={{color: brand.colors.text, fontWeight: '600'}}>{value}</Text>
    </View>
  );
}

/** Buy/Sell toggle: filled in the side's colour when active, outlined otherwise. */
function SideToggle({label, active, color, onPress}: {label: string; active: boolean; color: string; onPress: () => void}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{selected: active}}
      onPress={onPress}
      style={{
        alignItems: 'center',
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1.5,
        borderColor: color,
        backgroundColor: active ? color : 'transparent',
      }}>
      <Text style={{color: active ? '#FFFFFF' : color, fontWeight: '800', fontSize: 16}}>{label}</Text>
    </Pressable>
  );
}
