import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {api, type CryptoPortfolio, type CryptoQuote} from '../../api/client';
import {useAuth} from '../../state/AuthContext';
import {useTheme} from '../../theme/ThemeContext';
import {headerGradient} from '../../theme/color';
import {useNav, type NavParams, type Screen} from '../../navigation/NavContext';
import {Card, Gradient, IconTile} from '../../components/ui';
import {DOWN, ERROR_TEXT, UP, formatPct, formatQty, formatUsd, meta} from '../../data/crypto';

const ACTIONS: {label: string; glyph: string; screen: Screen; params?: NavParams}[] = [
  {label: 'Deposit', glyph: '↓', screen: 'deposit', params: {entry: 'portfolio'}},
  {label: 'Buy', glyph: '+', screen: 'trade', params: {side: 'BUY', entry: 'portfolio'}},
  {label: 'Sell', glyph: '−', screen: 'trade', params: {side: 'SELL', entry: 'portfolio'}},
  {label: 'Markets', glyph: '↗', screen: 'markets'},
];

/** Crypto home: total balance across assets, 24h P&L, onboarding checklist and holdings. */
export function PortfolioScreen() {
  const {brand} = useTheme();
  const {user} = useAuth();
  const {navigate, reset} = useNav();
  const [data, setData] = useState<CryptoPortfolio | null>(null);
  const [quotes, setQuotes] = useState<Record<string, CryptoQuote>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const [p, m] = await Promise.all([api.cryptoPortfolio(), api.cryptoMarket()]);
      setData(p);
      setQuotes(Object.fromEntries(m.quotes.map((q) => [q.asset, q])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const {from, to} = headerGradient(brand.colors.primary);
  // Value 24h ago, from each coin's 24h change; cash does not move.
  const prevTotal = (data?.holdings ?? []).reduce((s, h) => {
    const chg = quotes[h.asset]?.change24hPct ?? 0;
    return s + h.valueUsd / (1 + chg / 100);
  }, 0);
  const pnl = data ? data.totalUsd - prevTotal : 0;
  const pnlPct = prevTotal > 0 ? (pnl / prevTotal) * 100 : 0;
  const btc = quotes.BTC?.priceUsd;
  const ob = data?.onboarding;
  const onboardingDone = !!(ob?.firstDepositAt && ob?.firstTradeAt);

  return (
    <ScrollView
      style={{backgroundColor: brand.colors.background}}
      contentContainerStyle={{paddingBottom: 24}}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor="#FFFFFF" />}>
      <Gradient from={from} to={brand.colors.background} height={320} />

      <View style={{flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 16}}>
        <IconTile glyph={brand.monogram} size={36} fontScale={0.5} color={brand.colors.primary} background="#FFFFFF" />
        <Text style={{color: '#FFFFFF', fontSize: 20, fontWeight: '800', marginLeft: 10}}>{brand.shortName}</Text>
        <View style={{flex: 1}} />
        <Pressable accessibilityRole="button" onPress={() => reset('profile')} hitSlop={8}>
          <Text style={{color: '#FFFFFF', fontSize: 15, fontWeight: '600'}}>{user?.name ?? 'Profile'}</Text>
        </Pressable>
      </View>

      <View style={{paddingHorizontal: 20, marginTop: 28}}>
        <Text style={{color: '#FFFFFF', opacity: 0.85, fontSize: 14}}>Total balance</Text>
        <Text style={{color: '#FFFFFF', fontSize: 36, fontWeight: '800', marginTop: 6}}>
          {data ? formatUsd(data.totalUsd) : '—'}
        </Text>
        <View style={{flexDirection: 'row', alignItems: 'center', marginTop: 6}}>
          {data ? (
            <Text style={{color: pnl >= 0 ? UP : DOWN, fontWeight: '700', fontSize: 14}}>
              {pnl >= 0 ? '▲' : '▼'} {formatUsd(Math.abs(pnl))} ({formatPct(pnlPct)}) 24h
            </Text>
          ) : null}
          {data && btc ? (
            <Text style={{color: '#FFFFFF', opacity: 0.75, fontSize: 14, marginLeft: 12}}>
              ≈ {(data.totalUsd / btc).toFixed(6)} BTC
            </Text>
          ) : null}
        </View>
        {error ? <Text style={{color: ERROR_TEXT, marginTop: 8, fontWeight: '600'}}>Could not load: {error}</Text> : null}
      </View>

      <View
        style={{
          flexDirection: 'row',
          marginHorizontal: 16,
          marginTop: 24,
          paddingVertical: 16,
          borderRadius: 20,
          backgroundColor: brand.colors.surface,
          borderWidth: 1,
          borderColor: brand.colors.border,
        }}>
        {ACTIONS.map((a) => (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            onPress={() => navigate(a.screen, a.params)}
            style={({pressed}) => ({flex: 1, alignItems: 'center', opacity: pressed ? 0.6 : 1})}>
            <IconTile glyph={a.glyph} size={48} round fontScale={0.55} color="#FFFFFF" background={brand.colors.primary} />
            <Text style={{color: brand.colors.text, fontSize: 13, fontWeight: '600', marginTop: 8}}>{a.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={{paddingHorizontal: 16, marginTop: 20}}>
        {ob && !onboardingDone ? (
          <Card>
            <Text style={{color: brand.colors.text, fontSize: 17, fontWeight: '800'}}>Get started</Text>
            <Text style={{color: brand.colors.muted, fontSize: 13, marginTop: 2, marginBottom: 8}}>
              Finish these steps to start trading.
            </Text>
            <Step done label="Create your account" />
            <Step done={ob.kycStatus === 'VERIFIED'} failed={ob.kycStatus === 'REJECTED'} label="Verify your identity" />
            <Step
              done={!!ob.firstDepositAt}
              label="Make your first deposit"
              cta={ob.kycStatus === 'VERIFIED' ? 'Deposit' : undefined}
              onPress={() => navigate('deposit', {entry: 'onboarding'})}
            />
            <Step
              done={!!ob.firstTradeAt}
              label="Buy your first crypto"
              cta={ob.firstDepositAt ? 'Buy' : undefined}
              onPress={() => navigate('trade', {side: 'BUY', asset: 'BTC', entry: 'onboarding'})}
            />
          </Card>
        ) : null}

        <Text style={{color: brand.colors.text, fontSize: 18, fontWeight: '800', marginTop: 8, marginBottom: 10}}>Your assets</Text>
        <Card>
          {(data?.holdings ?? []).length === 0 ? (
            <Text style={{color: brand.colors.muted}}>No assets yet. Make a deposit to get started.</Text>
          ) : (
            (data?.holdings ?? []).map((h, i) => {
              const m = meta(h.asset);
              const chg = quotes[h.asset]?.change24hPct;
              return (
                <Pressable
                  key={h.asset}
                  accessibilityRole="button"
                  disabled={h.asset === 'USD'}
                  onPress={() => navigate('trade', {asset: h.asset, entry: 'portfolio'})}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 12,
                    borderTopWidth: i === 0 ? 0 : 1,
                    borderTopColor: brand.colors.border,
                  }}>
                  <IconTile glyph={m.glyph} size={40} round fontScale={0.5} color="#FFFFFF" background={m.color} />
                  <View style={{flex: 1, marginLeft: 12}}>
                    <Text style={{color: brand.colors.text, fontSize: 15, fontWeight: '700'}}>{h.asset}</Text>
                    <Text style={{color: brand.colors.muted, fontSize: 12, marginTop: 2}}>{formatQty(h.quantity, h.asset)}</Text>
                  </View>
                  <View style={{alignItems: 'flex-end'}}>
                    <Text style={{color: brand.colors.text, fontSize: 15, fontWeight: '700'}}>{formatUsd(h.valueUsd)}</Text>
                    {chg !== undefined && h.asset !== 'USDC' ? (
                      <Text style={{color: chg >= 0 ? UP : DOWN, fontSize: 12, marginTop: 2}}>{formatPct(chg)}</Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })
          )}
        </Card>
      </View>
    </ScrollView>
  );
}

function Step({
  done,
  failed,
  label,
  cta,
  onPress,
}: {
  done: boolean;
  failed?: boolean;
  label: string;
  cta?: string;
  onPress?: () => void;
}) {
  const {brand} = useTheme();
  const color = failed ? DOWN : done ? UP : brand.colors.muted;
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', paddingVertical: 8}}>
      <Text style={{color, fontSize: 18, width: 26, fontWeight: '800'}}>{failed ? '✕' : done ? '✓' : '○'}</Text>
      <Text style={{flex: 1, color: done ? brand.colors.muted : brand.colors.text, fontSize: 15, fontWeight: '600'}}>{label}</Text>
      {!done && cta && onPress ? (
        <Pressable
          accessibilityRole="button"
          onPress={onPress}
          style={{backgroundColor: brand.colors.primary, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6}}>
          <Text style={{color: '#FFFFFF', fontWeight: '700'}}>{cta}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
