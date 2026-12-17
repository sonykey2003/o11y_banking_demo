import React, {useState} from 'react';
import {Alert, ScrollView, Text, View} from 'react-native';
import {useAuth} from '../../state/AuthContext';
import {useTheme} from '../../theme/ThemeContext';
import {useNav} from '../../navigation/NavContext';
import {ApiError} from '../../api/client';
import {BrandLogo} from '../../components/BrandLogo';
import {Chip, Field, PrimaryButton, TopBar} from '../../components/ui';
import {CHANNELS, COUNTRIES} from '../../data/crypto';

// Step 1 of both Business Journeys (registration -> first deposit / first trade).
// The backend runs KYC inline, so a successful sign-up lands on a verified account.
export function SignUpScreen() {
  const {brand} = useTheme();
  const {register} = useAuth();
  const {back, reset} = useNav();
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [country, setCountry] = useState('SG');
  const [channel, setChannel] = useState('organic');
  const [loading, setLoading] = useState(false);

  const onSubmit = async () => {
    const u = username.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,32}$/.test(u)) {
      Alert.alert('Check username', 'Use 3-32 letters, digits, dots or underscores.');
      return;
    }
    if (name.trim().length < 2) {
      Alert.alert('Check name', 'Enter your full name.');
      return;
    }
    setLoading(true);
    try {
      const res = await register({username: u, name: name.trim(), country, channel});
      reset('portfolio');
      if (res.kycStatus !== 'VERIFIED') {
        Alert.alert('Verification needed', 'We could not verify your identity yet, so deposits are disabled.');
      }
    } catch (e) {
      const msg =
        e instanceof ApiError && e.status === 409 ? 'That username is taken. Try another one.' : (e as Error).message;
      Alert.alert('Sign-up failed', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{flex: 1, backgroundColor: brand.colors.background}}>
      <TopBar title="Create account" onBack={back} />
      <ScrollView contentContainerStyle={{padding: 24}}>
        <View style={{alignItems: 'center', marginBottom: 20}}>
          <BrandLogo size={64} />
          <Text style={{marginTop: 12, fontSize: 20, fontWeight: '800', color: brand.colors.text}}>Join {brand.shortName}</Text>
          <Text style={{marginTop: 4, fontSize: 13, color: brand.colors.muted, textAlign: 'center'}}>
            Buy your first bitcoin in minutes. Identity is verified instantly.
          </Text>
        </View>

        <Field label="Username" autoCapitalize="none" autoCorrect={false} value={username} onChangeText={setUsername} placeholder="e.g. satoshi_fan" />
        <Field label="Full name" value={name} onChangeText={setName} placeholder="As on your ID" />

        <Text style={{color: brand.colors.muted, fontSize: 13, fontWeight: '600', marginBottom: 8}}>Country of residence</Text>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8}}>
          {COUNTRIES.map((c) => (
            <Chip key={c.id} label={c.label} selected={country === c.id} onPress={() => setCountry(c.id)} />
          ))}
        </View>

        <Text style={{color: brand.colors.muted, fontSize: 13, fontWeight: '600', marginBottom: 8}}>How did you hear about us?</Text>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', marginBottom: 16}}>
          {CHANNELS.map((c) => (
            <Chip key={c.id} label={c.label} selected={channel === c.id} onPress={() => setChannel(c.id)} />
          ))}
        </View>

        <PrimaryButton label="Create account & verify ID" onPress={onSubmit} loading={loading} />
        <Text style={{color: brand.colors.muted, fontSize: 12, textAlign: 'center', marginTop: 12}}>
          Demo only: no real identity check. Log back in later with this username and any password.
        </Text>
      </ScrollView>
    </View>
  );
}
