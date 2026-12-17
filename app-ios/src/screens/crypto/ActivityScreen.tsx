import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, Text, View} from 'react-native';
import {api, type CryptoActivityItem} from '../../api/client';
import {useTheme} from '../../theme/ThemeContext';
import {Card, IconTile, ScreenHeader} from '../../components/ui';
import {DOWN, ERROR_TEXT, UP, formatQty, formatUsd, meta} from '../../data/crypto';

const LABEL: Record<CryptoActivityItem['kind'], string> = {DEPOSIT: 'Deposit', BUY: 'Bought', SELL: 'Sold'};

export function ActivityScreen() {
  const {brand} = useTheme();
  const [items, setItems] = useState<CryptoActivityItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      setItems((await api.cryptoActivity()).items);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <ScrollView
      style={{backgroundColor: brand.colors.background}}
      contentContainerStyle={{padding: 20}}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={brand.colors.primaryText} />}>
      <ScreenHeader title="Activity" subtitle="Deposits and filled orders" />
      {error ? <Text style={{color: ERROR_TEXT, marginBottom: 12}}>Could not load: {error}</Text> : null}
      <Card>
        {items.length === 0 ? (
          <Text style={{color: brand.colors.muted}}>No activity yet.</Text>
        ) : (
          items.map((it, i) => {
            const m = meta(it.asset);
            const sign = it.kind === 'SELL' ? '−' : '+';
            return (
              <View
                key={it.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 12,
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderTopColor: brand.colors.border,
                }}>
                <IconTile glyph={m.glyph} size={36} round fontScale={0.5} color="#FFFFFF" background={m.color} />
                <View style={{flex: 1, marginLeft: 12}}>
                  <Text style={{color: brand.colors.text, fontWeight: '700'}}>
                    {LABEL[it.kind]} {it.asset}
                  </Text>
                  <Text style={{color: brand.colors.muted, fontSize: 12, marginTop: 2}}>
                    {new Date(it.createdAt).toLocaleString()} · {it.detail.replace('_', ' ')}
                  </Text>
                </View>
                <View style={{alignItems: 'flex-end'}}>
                  <Text style={{color: it.kind === 'SELL' ? DOWN : UP, fontWeight: '700'}}>
                    {sign}
                    {formatQty(it.quantity, it.asset)}
                  </Text>
                  <Text style={{color: brand.colors.muted, fontSize: 12, marginTop: 2}}>{formatUsd(it.amountUsd)}</Text>
                </View>
              </View>
            );
          })
        )}
      </Card>
    </ScrollView>
  );
}
