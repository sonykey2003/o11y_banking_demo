import React, {useState} from 'react';
import {Alert, ScrollView, Text, View} from 'react-native';
import {ApiError, api} from '../../api/client';
import {useAuth} from '../../state/AuthContext';
import {useTheme} from '../../theme/ThemeContext';
import {useNav} from '../../navigation/NavContext';
import {Card, Chip, Field, ListRow, PrimaryButton, TopBar} from '../../components/ui';
import {DEPOSIT_METHODS, formatQty, formatUsd} from '../../data/crypto';
import {telemetry} from '../../telemetry';

const CRYPTO_IN = ['BTC', 'ETH', 'USDC'];
const QUICK_USD = [100, 500, 1000, 5000];

/**
 * Fund the account. Fiat methods credit USD cash; a crypto transfer credits the coin.
 * RUM milestones: crypto_deposit_submit -> crypto_deposit_complete (+ crypto_first_deposit,
 * the last step of the "registration -> first deposit" journey) or crypto_deposit_failed.
 */
export function DepositScreen() {
  const {brand} = useTheme();
  const {user} = useAuth();
  const {params, back, reset} = useNav();
  const entry = String(params.entry ?? 'direct');
  const [method, setMethod] = useState('bank_transfer');
  const [asset, setAsset] = useState('BTC');
  const [amount, setAmount] = useState('500');
  const [submitting, setSubmitting] = useState(false);

  const fiat = DEPOSIT_METHODS.find((m) => m.id === method)?.fiat ?? true;
  const depositAsset = fiat ? 'USD' : asset;

  const pickMethod = (id: string) => {
    setMethod(id);
    const isFiat = DEPOSIT_METHODS.find((m) => m.id === id)?.fiat ?? true;
    setAmount(isFiat ? '500' : asset === 'USDC' ? '500' : asset === 'ETH' ? '0.25' : '0.01');
  };

  const onSubmit = async () => {
    const amt = Number(amount);
    if (!(amt > 0)) {
      Alert.alert('Check amount', 'Enter an amount greater than 0.');
      return;
    }
    setSubmitting(true);
    const base = {'crypto.deposit.method': method, 'crypto.asset': depositAsset, 'bank.entry': entry};
    telemetry.trackEvent('crypto_deposit_submit', base);
    try {
      const res = await api.cryptoDeposit({method, asset: depositAsset, amount: amt});
      const done = {...base, 'crypto.deposit.amount_usd': res.amountUsd, 'crypto.deposit.first': res.firstDeposit};
      telemetry.trackEvent('crypto_deposit_complete', done);
      if (res.firstDeposit && user) {
        telemetry.trackEvent('crypto_first_deposit', {...done, 'crypto.onboarding.id': user.customerId});
      }
      Alert.alert(
        res.firstDeposit ? 'First deposit received! 🎉' : 'Deposit received',
        `${formatQty(res.amount, res.asset)} (${formatUsd(res.amountUsd)}) is in your wallet.${res.firstDeposit ? ' Ready to make your first trade?' : ''}`,
      );
      reset('portfolio');
    } catch (e) {
      telemetry.trackEvent('crypto_deposit_failed', {...base, 'bank.http.status': e instanceof ApiError ? e.status : 0});
      telemetry.reportError(e);
      const msg =
        e instanceof ApiError && e.status === 403
          ? 'Your identity is not verified yet, so deposits are disabled.'
          : e instanceof ApiError && e.message === 'amount_out_of_range'
            ? 'Deposits must be worth between $10 and $1,000,000.'
            : (e as Error).message;
      Alert.alert('Deposit failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <View style={{flex: 1, backgroundColor: brand.colors.background}}>
      <TopBar title="Deposit" onBack={back} />
      <ScrollView contentContainerStyle={{padding: 20}}>
        <Text style={{color: brand.colors.muted, fontWeight: '700', fontSize: 12, marginBottom: 6, marginLeft: 4}}>METHOD</Text>
        <Card>
          {DEPOSIT_METHODS.map((m) => (
            <ListRow
              key={m.id}
              glyph={m.glyph}
              title={m.label}
              subtitle={m.fiat ? 'Adds USD cash · instant' : 'Send BTC, ETH or USDC from another wallet'}
              trailing={m.id === method ? '✓' : ' '}
              onPress={() => pickMethod(m.id)}
            />
          ))}
        </Card>

        {!fiat ? (
          <View style={{flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6}}>
            {CRYPTO_IN.map((a) => (
              <Chip key={a} label={a} selected={a === asset} onPress={() => setAsset(a)} />
            ))}
          </View>
        ) : null}

        <Field label={`Amount (${depositAsset})`} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
        {fiat ? (
          <View style={{flexDirection: 'row', flexWrap: 'wrap', marginTop: -6, marginBottom: 10}}>
            {QUICK_USD.map((v) => (
              <Chip key={v} label={`$${v.toLocaleString()}`} selected={Number(amount) === v} onPress={() => setAmount(String(v))} />
            ))}
          </View>
        ) : null}

        <PrimaryButton label={`Deposit ${depositAsset === 'USD' ? formatUsd(Number(amount) || 0) : `${amount} ${depositAsset}`}`} onPress={onSubmit} loading={submitting} />
      </ScrollView>
    </View>
  );
}
