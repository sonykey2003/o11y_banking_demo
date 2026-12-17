import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import {BackHandler} from 'react-native';
import {telemetry} from '../telemetry';
import type {BrandKind} from '../../brands/brands';

export type BankTab = 'home' | 'accounts' | 'wealth' | 'rewards' | 'services';
export type CryptoTab = 'portfolio' | 'markets' | 'trade' | 'activity' | 'profile';
export type TabScreen = BankTab | CryptoTab;
export type Screen =
  | 'login'
  | 'signup'
  | TabScreen
  | 'deposit'
  | 'transfer'
  | 'scan'
  | 'statements'
  | 'limits'
  | 'apply'
  | 'fx'
  | 'inbox'
  | 'brands'
  | 'demo';

export const BANK_TABS: BankTab[] = ['home', 'accounts', 'wealth', 'rewards', 'services'];
export const CRYPTO_TABS: CryptoTab[] = ['portfolio', 'markets', 'trade', 'activity', 'profile'];
export const TABS: TabScreen[] = [...BANK_TABS, ...CRYPTO_TABS];

/** Landing screen after login for a brand kind. */
export const homeFor = (kind: BrandKind): TabScreen => (kind === 'crypto' ? 'portfolio' : 'home');

// Screens that only exist in one of the two app flavours. Everything else (login, brand
// picker, demo controls) is shared.
const CRYPTO_ONLY: Screen[] = [...CRYPTO_TABS, 'signup', 'deposit'];
const BANK_ONLY: Screen[] = [...BANK_TABS, 'transfer', 'scan', 'statements', 'limits', 'apply', 'fx', 'inbox'];

export function screenAllowed(screen: Screen, kind: BrandKind): boolean {
  return kind === 'crypto' ? !BANK_ONLY.includes(screen) : !CRYPTO_ONLY.includes(screen);
}

// Names reported to RUM as `screen.name`. They label the screen nodes of the DXA journey
// map, so keep them human-readable and stable (renaming one splits its history in two).
export const SCREEN_NAMES: Record<Screen, string> = {
  login: 'Login',
  signup: 'Crypto Sign Up',
  portfolio: 'Portfolio',
  markets: 'Markets',
  trade: 'Trade',
  activity: 'Activity',
  profile: 'Profile',
  deposit: 'Deposit',
  home: 'Home',
  accounts: 'Accounts',
  wealth: 'Wealth',
  rewards: 'Rewards',
  services: 'Services',
  transfer: 'Transfer',
  scan: 'Scan & Pay',
  statements: 'Statements',
  limits: 'Transaction Limits',
  apply: 'Apply',
  fx: 'FX',
  inbox: 'Inbox',
  brands: 'Brand Picker',
  demo: 'Demo Controls',
};

/** Optional data for the screen being opened, e.g. a scanned amount or a chosen product. */
export type NavParams = Record<string, string | number | undefined>;

interface Entry {
  screen: Screen;
  params: NavParams;
}

interface NavContextValue {
  screen: Screen;
  params: NavParams;
  /** Open a screen on top of the current one; back() returns to it. */
  navigate: (s: Screen, params?: NavParams) => void;
  /** Replace the whole history: tab switches, after login, after logout. */
  reset: (s: Screen) => void;
  back: () => void;
}

const NavContext = createContext<NavContextValue | undefined>(undefined);

export function NavProvider({children}: {children: React.ReactNode}) {
  const [stack, setStack] = useState<Entry[]>([{screen: 'login', params: {}}]);
  const top = stack[stack.length - 1];

  // Every screen change, including the first, feeds the RUM screen tracker (no-op unless
  // RUM is configured). telemetry holds the first one until the SDK has finished installing.
  useEffect(() => {
    telemetry.trackScreen(SCREEN_NAMES[top.screen]);
  }, [top]);

  const navigate = useCallback((s: Screen, params: NavParams = {}) => {
    setStack((st) => [...st, {screen: s, params}]);
  }, []);

  const reset = useCallback((s: Screen) => {
    setStack([{screen: s, params: {}}]);
  }, []);

  const back = useCallback(() => {
    setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  }, []);

  // Android hardware back pops the stack; on the root screen it falls through to the OS.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 1) {
        back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [stack.length, back]);

  return (
    <NavContext.Provider value={{screen: top.screen, params: top.params, navigate, reset, back}}>
      {children}
    </NavContext.Provider>
  );
}

export function useNav(): NavContextValue {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error('useNav must be used within NavProvider');
  return ctx;
}
