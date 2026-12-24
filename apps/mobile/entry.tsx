import { archive } from './src/offline/archive';
import { sqliteStorage } from './src/offline/storage';
import { openDatabaseAsync } from 'expo-sqlite';
import { checkpoints } from './src/inbox/cursor';
import { randomUUID } from 'expo-crypto';
import { registerRootComponent } from 'expo';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, StatusBar, useColorScheme } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createApi, storeKey } from './src/api';
import { adminReceipts } from './src/admin/gateway';
import { App, Configuration } from './src/app';
import { NativeTypography } from './src/fonts';
import { Session } from './src/session';
import { dark, light } from './src/ui';

function configuredSession() {
  const origin = process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN;
  if (!origin) return null;
  try {
    const key = storeKey(origin);
    const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
    const storage = sqliteStorage(() => openDatabaseAsync('kanghan-orders-v1.db'));
    return new Session(
      createApi(
        origin,
        fetch,
        undefined,
        checkpoints(() => openDatabaseAsync('replay.db')),
        archive(storage),
        adminReceipts(storage),
      ),
      {
        read: () => SecureStore.getItemAsync(key, options),
        save: (token) => SecureStore.setItemAsync(key, token, options),
        clear: () => SecureStore.deleteItemAsync(key, options),
      },
      randomUUID,
    );
  } catch {
    return null;
  }
}
const session = configuredSession();

function Root() {
  const night = useColorScheme() === 'dark';
  const palette = night ? dark : light;
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    session?.foreground(AppState.currentState === 'active');
    void session?.start();
    const listener = AppState.addEventListener('change', (state) => {
      session?.foreground(state === 'active');
      setActive(state === 'active');
    });
    return () => {
      session?.foreground(false);
      listener.remove();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <NativeTypography>
        <StatusBar barStyle={night ? 'light-content' : 'dark-content'} />
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.canvas }}>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            {!session ? (
              <Configuration />
            ) : (
              <App session={session} active={active} />
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </NativeTypography>
    </SafeAreaProvider>
  );
}
registerRootComponent(Root);
