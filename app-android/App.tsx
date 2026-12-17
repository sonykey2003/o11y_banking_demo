import React, {useEffect} from 'react';
import {SafeAreaView, StatusBar, View} from 'react-native';
import {AuthProvider, useAuth} from './src/state/AuthContext';
import {ThemeProvider, useTheme} from './src/theme/ThemeContext';
import {headerGradient, inkOn} from './src/theme/color';
import {NavProvider, TABS, homeFor, screenAllowed, useNav, type Screen, type TabScreen} from './src/navigation/NavContext';
import {TabBar} from './src/components/TabBar';
import {LoginScreen} from './src/screens/LoginScreen';
import {HomeScreen} from './src/screens/HomeScreen';
import {AccountsScreen} from './src/screens/AccountsScreen';
import {WealthScreen} from './src/screens/WealthScreen';
import {RewardsScreen} from './src/screens/RewardsScreen';
import {ServicesScreen} from './src/screens/ServicesScreen';
import {TransferScreen} from './src/screens/TransferScreen';
import {ScanPayScreen} from './src/screens/ScanPayScreen';
import {StatementsScreen} from './src/screens/StatementsScreen';
import {LimitsScreen} from './src/screens/LimitsScreen';
import {ApplyScreen} from './src/screens/ApplyScreen';
import {FxScreen} from './src/screens/FxScreen';
import {InboxScreen} from './src/screens/InboxScreen';
import {BrandPickerScreen} from './src/screens/BrandPickerScreen';
import {DemoControlsScreen} from './src/screens/DemoControlsScreen';
import {SignUpScreen} from './src/screens/crypto/SignUpScreen';
import {PortfolioScreen} from './src/screens/crypto/PortfolioScreen';
import {MarketsScreen} from './src/screens/crypto/MarketsScreen';
import {TradeScreen} from './src/screens/crypto/TradeScreen';
import {DepositScreen} from './src/screens/crypto/DepositScreen';
import {ActivityScreen} from './src/screens/crypto/ActivityScreen';
import {ProfileScreen} from './src/screens/crypto/ProfileScreen';

const SCREENS: Record<Screen, React.ComponentType> = {
  login: LoginScreen,
  signup: SignUpScreen,
  portfolio: PortfolioScreen,
  markets: MarketsScreen,
  trade: TradeScreen,
  deposit: DepositScreen,
  activity: ActivityScreen,
  profile: ProfileScreen,
  home: HomeScreen,
  accounts: AccountsScreen,
  wealth: WealthScreen,
  rewards: RewardsScreen,
  services: ServicesScreen,
  transfer: TransferScreen,
  scan: ScanPayScreen,
  statements: StatementsScreen,
  limits: LimitsScreen,
  apply: ApplyScreen,
  fx: FxScreen,
  inbox: InboxScreen,
  brands: BrandPickerScreen,
  demo: DemoControlsScreen,
};

// Reachable without logging in; everything else falls back to Login.
const PUBLIC: Screen[] = ['login', 'signup', 'brands', 'demo'];
// Screens that draw the brand gradient up into the status bar area.
const GRADIENT_TOP: Screen[] = ['home', 'portfolio'];

function Router() {
  const {screen, reset} = useNav();
  const {user} = useAuth();
  const {brand} = useTheme();

  // Switching between a bank and the crypto brand while logged in lands on that brand's home.
  const allowed = screenAllowed(screen, brand.kind);
  useEffect(() => {
    if (!allowed) reset(user ? homeFor(brand.kind) : 'login');
  }, [allowed, user, brand.kind, reset]);

  const target: Screen = allowed ? screen : user ? homeFor(brand.kind) : 'login';
  const current: Screen = user || PUBLIC.includes(target) ? target : 'login';
  const isTab = TABS.includes(current as TabScreen);
  const isHome = GRADIENT_TOP.includes(current);
  const Content = SCREENS[current];
  // Home draws its gradient up into the status bar area; other screens stay neutral.
  const topColor = isHome ? headerGradient(brand.colors.primary).from : brand.colors.background;

  return (
    <>
      {/* Two SafeAreaViews: the first paints only the top inset, the second the rest. */}
      <SafeAreaView style={{flex: 0, backgroundColor: topColor}} />
      <SafeAreaView style={{flex: 1, backgroundColor: isTab ? brand.colors.surface : brand.colors.background}}>
        <StatusBar
          barStyle={inkOn(isHome ? brand.colors.primary : topColor) === '#FFFFFF' ? 'light-content' : 'dark-content'}
          backgroundColor={topColor}
        />
        <View style={{flex: 1, backgroundColor: brand.colors.background}}>
          <Content />
        </View>
        {isTab ? <TabBar current={current as TabScreen} /> : null}
      </SafeAreaView>
    </>
  );
}

export default function App(): React.JSX.Element {
  return (
    <ThemeProvider>
      <AuthProvider>
        <NavProvider>
          <Router />
        </NavProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
