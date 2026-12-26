import { Checkout } from './checkout/screen';
import { Administration } from './admin/screen';
import { Notifications } from './inbox/screen';
import { Kitchen } from './kitchen/screen';
import { Workspace } from './orders/workspace';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, ScrollView, View, useColorScheme } from 'react-native';
import { copy, type Locale } from './copy';
import { fontLicense } from './font-license';
import { Dashboard } from './home';
import { Login } from './login';
import { Text } from './native-typography';
import { clearPrinterConfiguration } from './printer/bluetooth';
import type { Session } from './session';
import { Action, Colors, Icon, Language, Top, dark, light } from './ui';

type AppProps = {
  session: Session;
  active?: boolean;
  onLocaleChange?: (language: Locale) => void;
};
export function Configuration() {
  const [locale, select] = useState<Locale>('lo');
  const p = useColorScheme() === 'dark' ? dark : light;
  const t = copy[locale];
  return (
    <Colors.Provider value={p}>
      <View style={{ flex: 1, backgroundColor: p.canvas }}>
        <Top>
          <Language locale={locale} select={select} openByDefault />
        </Top>
        <View
          style={{
            alignSelf: 'center',
            margin: 14,
            padding: 15,
            width: '90%',
            maxWidth: 440,
            gap: 8,
            backgroundColor: p.paper,
            borderColor: p.line,
            borderWidth: 1,
            borderRadius: 16,
          }}
        >
          <Icon name="offline" color={p.accent} />
          <Text
            testID="server-configuration"
            accessibilityRole="alert"
            style={{ color: p.ink, fontSize: 16, lineHeight: 25 }}
          >
            {t.config}
          </Text>
        </View>
      </View>
    </Colors.Provider>
  );
}
export function App({ session, active = true, onLocaleChange }: AppProps) {
  const [locale, setLocale] = useState<Locale>('lo');
  const [notices, showNotices] = useState(false);
  const t = copy[locale],
    p = useColorScheme() === 'dark' ? dark : light;
  const screen = useSyncExternalStore(session.subscribe, session.snapshot);
  useEffect(() => {
    if (screen.page === 'login' || screen.page === 'erase') clearPrinterConfiguration();
  }, [screen.page]);
  // Remove fields and business data from the tree while inactive. Keep the user's language.
  if (!active) return null;
  const select = (next: Locale) => {
    setLocale(next);
    onLocaleChange?.(next);
  };
  const props = { locale, select, session };
  if (screen.page === 'home' && screen.administration)
    return (
      <Colors.Provider value={p}>
        <Administration
          access={screen.administration}
          location={screen.active.locationName}
          locale={locale}
          select={select}
          leave={session.closeAdmin}
        />
      </Colors.Provider>
    );
  if (screen.page === 'home' && screen.cashier)
    return (
      <Colors.Provider value={p}>
        <Checkout {...props} home={screen} cashier={screen.cashier} />
      </Colors.Provider>
    );
  if (screen.page === 'home' && screen.showInbox && session.inbox)
    return (
      <Colors.Provider value={p}>
        <Notifications {...props} home={screen} box={session.inbox} />
      </Colors.Provider>
    );
  if (screen.page === 'home' && screen.board)
    return (
      <Colors.Provider value={p}>
        <Kitchen {...props} home={screen} board={screen.board} />
      </Colors.Provider>
    );
  if (screen.page === 'home' && session.ordering)
    return (
      <Colors.Provider value={p}>
        <Workspace {...props} desk={session.ordering} home={screen} />
      </Colors.Provider>
    );
  if (screen.page === 'home')
    return (
      <Colors.Provider value={p}>
        <Dashboard {...props} home={screen} />
      </Colors.Provider>
    );
  return (
    <Colors.Provider value={p}>
      <ScrollView
        key={notices ? 'notices' : screen.page}
        style={{ flex: 1, backgroundColor: p.canvas }}
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {notices ? (
          <View style={{ alignSelf: 'center', maxWidth: 720, padding: 20, gap: 20 }}>
            <Action testID="back" label={t.back} onPress={() => showNotices(false)} icon="arrow" />
            <Text style={{ color: p.ink, fontSize: 15, lineHeight: 25 }}>{fontLicense}</Text>
          </View>
        ) : screen.page === 'login' ? (
          <Login {...props} notices={() => showNotices(true)} problem={screen.problem} />
        ) : (
          <>
            <Top>
              <Language locale={locale} select={select} />
            </Top>
            <View
              style={{
                alignSelf: 'center',
                width: '100%',
                maxWidth: 440,
                padding: 24,
                gap: 16,
                flexGrow: 1,
                justifyContent: 'center',
              }}
            >
              {screen.page === 'pending' ? (
                <>
                  <ActivityIndicator size="large" color={p.accent} />
                  <Text style={{ textAlign: 'center', fontSize: 16, lineHeight: 26, color: p.muted }}>
                    {t.pending}
                  </Text>
                </>
              ) : (
                <>
                  <Text accessibilityRole="alert" style={{ color: p.ink, fontSize: 18, lineHeight: 30 }}>
                    {t[screen.problem]}
                  </Text>
                  {screen.page === 'locked' ? (
                    <Action
                      testID="retry"
                      label={t.retry}
                      icon="refresh"
                      onPress={() => void session.refresh()}
                    />
                  ) : null}
                  <Action
                    testID="logout"
                    secondary
                    label={screen.page === 'erase' ? t.erase : t.signOut}
                    icon="logout"
                    onPress={session.logout}
                  />
                </>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </Colors.Provider>
  );
}
