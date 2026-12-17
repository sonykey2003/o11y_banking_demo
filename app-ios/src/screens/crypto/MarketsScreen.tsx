import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, Text, View} from 'react-native';
import {api, type CryptoQuote} from '../../api/client';
import {useTheme} from '../../theme/ThemeContext';
import {useNav} from '../../navigation/NavContext';
import {Card, IconTile, ScreenHeader} from '../../components/ui';
import {DOWN, ERROR_TEXT, UP, formatPct, formatUsd, meta} from '../../data/crypto';
import {telemetry} from '../../telemetry';

export function MarketsScreen() {
  const {brand} = useTheme();
  const {navigate} = useNav();
  const [quotes, setQuotes] = useState<CryptoQuote[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      setQuotes((await api.cryptoMarket()).quotes);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = (asset: string) => {
    telemetry.trackEvent('crypto_asset_select', {'crypto.asset': asset});
    navigate('trade', {asset, entry: 'markets'});
  };

  return (
    <ScrollView
      style={{backgroundColor: brand.colors.background}}
      contentContainerStyle={{padding: 20}}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={brand.colors.primaryText} />}>
      <ScreenHeader title="Markets" subtitle="Live prices · pull to refresh" />
      {error ? <Text style={{color: ERROR_TEXT, marginBottom: 12}}>Could not load: {error}</Text> : null}
      <Card>
        {quotes.map((q, i) => {
          const m = meta(q.asset);
          const up = q.change24hPct >= 0;
          return (
            <Pressable
              key={q.asset}
              accessibilityRole="button"
              onPress={() => open(q.asset)}
              style={({pressed}) => ({
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 14,
                opacity: pressed ? 0.6 : 1,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: brand.colors.border,
              })}>
              <IconTile glyph={m.glyph} size={40} round fontScale={0.5} color="#FFFFFF" background={m.color} />
              <View style={{flex: 1, marginLeft: 12}}>
                <Text style={{color: brand.colors.text, fontSize: 15, fontWeight: '700'}}>{q.asset}</Text>
                <Text style={{color: brand.colors.muted, fontSize: 12, marginTop: 2}}>{q.name}</Text>
              </View>
              <View style={{alignItems: 'flex-end'}}>
                <Text style={{color: brand.colors.text, fontSize: 15, fontWeight: '700'}}>{formatUsd(q.priceUsd)}</Text>
                <View
                  style={{
                    marginTop: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 6,
                    backgroundColor: `${up ? UP : DOWN}22`,
                  }}>
                  <Text style={{color: up ? UP : DOWN, fontSize: 12, fontWeight: '700'}}>{formatPct(q.change24hPct)}</Text>
                </View>
              </View>
            </Pressable>
          );
        })}
      </Card>
      <Text style={{color: brand.colors.muted, fontSize: 12, textAlign: 'center'}}>Simulated prices for demo purposes only.</Text>
    </ScrollView>
  );
}
