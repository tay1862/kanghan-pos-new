import './src/browser-policy';
import { registerRootComponent } from 'expo';
import { useEffect, useState } from 'react';
import { StatusBar, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { adminReceipts } from './src/admin/gateway';
import { createApi } from './src/api';
import { App, Configuration } from './src/app';
import { NativeTypography } from './src/fonts';
import { archive } from './src/offline/archive';
import { browserStorage } from './src/offline/browser-storage';
import { Session } from './src/session';
import { dark, light } from './src/ui';

function configuredSession() {
  if (typeof window === 'undefined' || !window.isSecureContext || window.location.protocol !== 'https:')
    return null;
  const storage = browserStorage(window.indexedDB);
  // Session Storage keeps the expected account identity for this tab. The actual credential
  // stays in the server's HttpOnly cookie. A different sign-in invalidates this tab's binding.
  const key = 'kanghan.session.id';
  return new Session(
    createApi(
      window.location.origin,
      window.fetch.bind(window),
      undefined,
      undefined,
      archive(storage),
      adminReceipts(storage),
      'web',
    ),
    {
      async read() {
        return window.sessionStorage.getItem(key);
      },
      async save(value) {
        window.sessionStorage.setItem(key, value);
      },
      async clear() {
        window.sessionStorage.removeItem(key);
      },
    },
    () => window.crypto.randomUUID(),
  );
}

const session = configuredSession();
const visible = () => typeof document !== 'undefined' && document.visibilityState === 'visible';

function WebRoot() {
  const night = useColorScheme() === 'dark';
  const [active, setActive] = useState(visible);
  useEffect(() => {
    if (!session) return;
    const changed = () => {
      const foreground = visible();
      session.foreground(foreground);
      setActive(foreground);
    };
    const hide = () => {
      session.foreground(false);
      setActive(false);
    };
    changed();
    void session.start();
    document.addEventListener('visibilitychange', changed);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', changed);
    return () => {
      session.foreground(false);
      document.removeEventListener('visibilitychange', changed);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', changed);
    };
  }, []);
  return (
    <SafeAreaProvider>
      <NativeTypography>
        <StatusBar barStyle={night ? 'light-content' : 'dark-content'} />
        <SafeAreaView style={{ flex: 1, backgroundColor: (night ? dark : light).canvas }}>
          {session ? (
            <App
              session={session}
              active={active}
              onLocaleChange={(locale) => {
                document.documentElement.lang = locale;
              }}
            />
          ) : (
            <Configuration />
          )}
        </SafeAreaView>
      </NativeTypography>
    </SafeAreaProvider>
  );
}

registerRootComponent(WebRoot);
