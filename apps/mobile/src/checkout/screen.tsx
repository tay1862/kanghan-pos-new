import { useEffect, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import { type Locale, copy } from '../copy';
import { Label, Panel, Tap } from '../orders/components';
import { printerScope } from '../printer/bluetooth';
import type { Home, Session } from '../session';
import { Action, IconButton, PageHeader, useColors } from '../ui';
import type { Cashier } from './cashier';
import { Problem, TillContext, useTill } from './controls';
import { Payment, Refund, Split } from './forms';
import { Discount } from './discount-form';
import { cashText } from './labels';
import { Balance, History, Overview, Receipt, Review, ReviewActions } from './summary';

function Content({ session, location }: { session: Session; location: string }) {
  const { s, c, cashier } = useTill();
  if (s.pending && s.error)
    return (
      <Panel>
        <Problem />
        <Label size={13}>{s.pending.key}</Label>
        <Action testID="retry-cash" icon="refresh" label={c.retry} onPress={() => void cashier.retry()} />
        <Tap id="sign-out" icon="logout" label={c.signOut} press={session.logout} />
      </Panel>
    );
  switch (s.stage) {
    case 'overview':
      return <Overview location={location} />;
    case 'pay':
      return <Payment />;
    case 'refund':
      return <Refund />;
    case 'discount':
      return <Discount />;
    case 'split':
      return <Split />;
    case 'review':
      return <Review />;
    case 'receipt':
      return <Receipt />;
    case 'history':
      return <History />;
    case 'reload':
      return (
        <Panel>
          <Problem />
          <Action testID="cash-reload" icon="refresh" label={c.refresh} onPress={() => void cashier.open()} />
        </Panel>
      );
  }
}
type Props = {
  cashier: Cashier;
  session: Session;
  home: Home;
  locale: Locale;
  select: (lang: Locale) => void;
};
export function Checkout({ cashier, session, home, locale, select }: Props) {
  const s = useSyncExternalStore(cashier.subscribe, cashier.snapshot);
  const { width, fontScale } = useWindowDimensions(),
    wide = !!s.account && width / fontScale >= 830;
  const p = useColors(),
    c = copy[locale],
    t = cashText(locale);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cashier.back();
      return true;
    });
    return () => sub.remove();
  }, [cashier]);
  const locked = s.busy || !!s.pending;
  return (
    <TillContext.Provider value={{ cashier, s, locale, printerScope: printerScope(home) }}>
      <View style={{ flex: 1, backgroundColor: p.canvas }}>
        <PageHeader
          title={t('title')}
          titleId="cash-title"
          detail={`${home.active.locationName} · ${c.OWNER}`}
          language={{ locale, select }}
          start={
            !locked ? (
              <IconButton id="cash-back" name="back" label={c.back} press={() => cashier.back()} />
            ) : null
          }
          end={
            s.busy ? (
              <ActivityIndicator color={p.accent} style={{ width: 48 }} />
            ) : !s.pending ? (
              <IconButton id="cash-home" name="home" label={c.home} press={() => cashier.home()} />
            ) : null
          }
        />
        <ScrollView
          key={s.stage + (s.review?.warning ? 'warning' : '') + (s.pending && s.error ? 'retry' : '')}
          style={{ flex: 1, minHeight: 0 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            alignSelf: 'center',
            width: '100%',
            maxWidth: wide ? 1040 : 620,
            padding: wide ? 26 : 14,
            paddingBottom: 32,
            flexDirection: wide ? 'row' : 'column',
            gap: wide ? 20 : 14,
          }}
        >
          {s.account ? (
            <View style={wide ? { flex: 0.85 } : undefined}>
              <Balance account={s.account} compact={!wide && s.stage !== 'overview'} />
            </View>
          ) : null}
          <View style={{ gap: 14, ...(wide ? { flex: 1.15 } : {}) }} pointerEvents={s.busy ? 'none' : 'auto'}>
            <Content session={session} location={home.active.locationName} />
          </View>
        </ScrollView>
        <ReviewActions />
      </View>
    </TillContext.Provider>
  );
}
