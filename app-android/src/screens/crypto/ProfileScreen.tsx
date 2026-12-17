import React from 'react';
import {ScrollView, Text} from 'react-native';
import {useTheme} from '../../theme/ThemeContext';
import {useNav} from '../../navigation/NavContext';
import {useAuth} from '../../state/AuthContext';
import {Card, LinkButton, ListRow, ScreenHeader} from '../../components/ui';

export function ProfileScreen() {
  const {brand} = useTheme();
  const {navigate, reset} = useNav();
  const {user, logout} = useAuth();

  return (
    <ScrollView style={{backgroundColor: brand.colors.background}} contentContainerStyle={{padding: 20}}>
      <ScreenHeader title={user?.name ?? 'Profile'} subtitle={`${user?.customerId ?? ''} · ${brand.name}`} />
      <Text style={{color: brand.colors.muted, fontWeight: '700', fontSize: 12, marginBottom: 6, marginLeft: 4}}>WALLET</Text>
      <Card>
        <ListRow glyph="↓" title="Deposit" subtitle="Bank transfer, PayNow, card or crypto" onPress={() => navigate('deposit', {entry: 'profile'})} />
        <ListRow glyph="≡" title="Activity" subtitle="Deposits and orders" onPress={() => reset('activity')} />
      </Card>
      <Text style={{color: brand.colors.muted, fontWeight: '700', fontSize: 12, marginBottom: 6, marginLeft: 4}}>DEMO</Text>
      <Card>
        <ListRow glyph="◐" title="Switch brand" subtitle="Back to a bank, or another skin" onPress={() => navigate('brands')} />
        <ListRow glyph="⚙︎" title="Demo controls" subtitle="Inject faults and RUM errors" onPress={() => navigate('demo')} />
      </Card>
      <LinkButton
        label="Log out"
        onPress={() => {
          logout();
          reset('login');
        }}
      />
    </ScrollView>
  );
}
