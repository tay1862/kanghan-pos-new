import { archive } from './src/offline/archive';
import { sqliteStorage } from './src/offline/storage';
import { openDatabaseAsync } from 'expo-sqlite';
import { checkpoints } from './src/inbox/cursor';
import { randomUUID } from 'expo-crypto';
import { registerRootComponent } from 'expo';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, StatusBar, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createApi, storeKey } from './src/api';
import { adminReceipts } from './src/admin/gateway';
import { App } from './src/app';
import { copy } from './src/copy';
import { createDemo } from './src/demo';
import { NativeTypography } from './src/fonts';
import { Text } from './src/native-typography';
import { Session } from './src/session';
import { green } from './src/ui';

function configuredSession() {
  const origin = process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN;
  if (!origin) return createDemo(randomUUID);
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
      false,
      randomUUID,
    );
  } catch {
    return null;
  }
}
const session = configuredSession();

function Root() {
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
        <StatusBar barStyle="light-content" />
        <SafeAreaView style={{ flex: 1, backgroundColor: green }}>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            {!session ? (
              <View style={{ padding: 24 }}>
                <Text style={{ fontSize: 17, color: 'white', lineHeight: 30 }}>{copy.lo.config}</Text>
              </View>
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
