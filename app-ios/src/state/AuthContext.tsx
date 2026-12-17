import React, {createContext, useCallback, useContext, useState} from 'react';
import {api, setToken, type CryptoRegistration, type LoginResult} from '../api/client';
import {telemetry} from '../telemetry';

interface AuthUser {
  customerId: string;
  name: string;
  segment?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  login: (username: string, password: string) => Promise<void>;
  /** Crypto brand sign-up: creates the customer (with KYC) and signs them in. */
  register: (b: {username: string; name: string; country: string; channel: string}) => Promise<CryptoRegistration>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// Customer who logged in last in this app run. Anyone else gets a fresh anonymous RUM
// user, so each persona counts as its own user in DXA. (The first login after a launch
// also rotates: the stored ID may belong to whoever used the app before the restart.)
let lastCustomerId: string | null = null;

export function AuthProvider({children}: {children: React.ReactNode}) {
  const [user, setUser] = useState<AuthUser | null>(null);

  // `isNewSignUp`: whoever signs up is the visitor already on the device, so keep their RUM
  // user. Rotating here would split their Login/Sign Up screens from the rest of the journey.
  const signIn = useCallback(async (res: LoginResult, isNewSignUp = false) => {
    setToken(res.token);
    if (!isNewSignUp && res.customerId !== lastCustomerId) await telemetry.newAnonymousUser();
    lastCustomerId = res.customerId;
    // Synthetic customer ID and profile, so DXA user segments can split by persona.
    telemetry.setAttribute('bank.customer.id', res.customerId);
    telemetry.setAttribute('bank.customer.segment', res.segment ?? null);
    setUser({customerId: res.customerId, name: res.name, segment: res.segment});
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      try {
        const res = await api.login(username, password);
        await signIn(res);
        telemetry.trackEvent('login_submit', {result: 'success'});
      } catch (e) {
        telemetry.trackEvent('login_submit', {result: 'failure'});
        throw e;
      }
    },
    [signIn],
  );

  const register = useCallback(
    async (b: {username: string; name: string; country: string; channel: string}) => {
      try {
        const res = await api.cryptoRegister(b);
        await signIn(res, true);
        telemetry.trackEvent('crypto_signup_submit', {result: 'success', 'crypto.signup.channel': b.channel});
        // Business Journey / DXA milestone. Same correlation tag as the backend spans.
        telemetry.trackEvent('crypto_signup_complete', {
          'crypto.onboarding.id': res.customerId,
          'crypto.kyc.status': res.kycStatus,
          'crypto.signup.channel': res.channel,
          'crypto.customer.country': res.country,
        });
        return res;
      } catch (e) {
        telemetry.trackEvent('crypto_signup_submit', {result: 'failure', 'crypto.signup.channel': b.channel});
        throw e;
      }
    },
    [signIn],
  );

  const logout = useCallback(() => {
    telemetry.trackEvent('logout');
    telemetry.setAttribute('bank.customer.id', null);
    telemetry.setAttribute('bank.customer.segment', null);
    setToken(null);
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{user, login, register, logout}}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
