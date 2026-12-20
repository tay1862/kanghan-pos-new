import { inboxText } from '../inbox/labels';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import type { Locale } from '../copy';
import { Label, Panel, Tap } from '../orders/components';
import type { Home, Session } from '../session';
import { Action, Icon, Language, Top } from '../ui';
import type { Board } from './board';
import { Cards, Queue } from './cards';
import { StationContext, useStation } from './context';
import { Products, StockEdit } from './stock';
import { Filters, Tabs } from './toolbar';

type Props = { home: Home; session: Session; board: Board; locale: Locale; select: (locale: Locale) => void };
function Header({ home, session, locale }: Pick<Props, 'home' | 'session' | 'locale'>) {
  const { s, p, board, c, demo, t } = useStation();
  const [choose, show] = useState(false);
  const locked = s.selected.length > 0 || !!s.pending || !!s.product;
  const multiple = s.stations.length > 1 && !locked;
  const name = (station: typeof s.active) =>
    demo && station ? t(station.id === 'bar' ? 'bar' : 'kitchen') : (station?.name ?? c.work);
  return (
    <View style={{ backgroundColor: p.paper }}>
      <View
        style={{
          width: '100%',
          maxWidth: 1170,
          alignSelf: 'center',
          paddingHorizontal: 9,
          paddingVertical: 10,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {!s.pending ? (
            <Tap
              id="board-back"
              icon="back"
              iconOnly
              label={c.back}
              press={() => (choose ? show(false) : board.back())}
            />
          ) : null}
          <Pressable
            style={{ flex: 1, gap: 1, minHeight: 48, justifyContent: 'center' }}
            testID="station-switch"
            accessibilityRole={multiple ? 'button' : 'text'}
            disabled={!multiple}
            accessibilityState={multiple ? { expanded: choose } : undefined}
            onPress={() => show(!choose)}
          >
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <Icon name="PRODUCTION" size={22} color={p.accent} />
              <Label bold size={20}>
                {name(s.active)}
              </Label>
              {multiple ? <Icon name="down" color={p.accent} size={18} /> : null}
            </View>
            <Label size={13} tone={p.muted}>
              {home.active.locationName}
            </Label>
          </Pressable>
          {session.inbox && !locked && !s.busy ? (
            <Pressable
              accessibilityRole="button"
              testID="station-notices"
              accessibilityLabel={[inboxText(locale)('title'), c.unread, home.overview.unreadCount].join(', ')}
              style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
              onPress={() => session.openInbox()}
            >
              <Icon name="bell" color={p.accent} size={24} />
              {home.overview.unreadCount ? (
                <View
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 0,
                    paddingHorizontal: 5,
                    borderRadius: 10,
                    backgroundColor: p.sand,
                  }}
                >
                  <Label size={12} tone={p.warning} bold>
                    {home.overview.unreadCount > 99 ? '99+' : home.overview.unreadCount}
                  </Label>
                </View>
              ) : null}
            </Pressable>
          ) : null}
          {s.busy ? (
            <ActivityIndicator color={p.accent} style={{ width: 44 }} />
          ) : !locked ? (
            <Tap
              id="station-refresh"
              icon="refresh"
              label={c.refresh}
              iconOnly
              press={() => void board.refresh()}
            />
          ) : null}
        </View>
        {choose && multiple ? (
          <ScrollView style={{ maxHeight: 180 }} keyboardShouldPersistTaps="handled">
            {s.stations.map((station) => (
              <Pressable
                key={station.id}
                testID={`station-${station.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: station.id === s.active?.id }}
                onPress={() => {
                  show(false);
                  void board.switchStation(station.id);
                }}
                style={{
                  minHeight: 50,
                  alignItems: 'center',
                  flexDirection: 'row',
                  paddingHorizontal: 17,
                  borderRadius: 13,
                  gap: 12,
                  backgroundColor: station.id === s.active?.id ? p.tint : p.paper,
                }}
              >
                <Icon name="branch" color={p.accent} />
                <Label bold>{name(station)}</Label>
                {station.id === s.active?.id ? <Icon name="check" color={p.accent} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
      </View>
      {s.active && !locked ? <Tabs /> : null}
    </View>
  );
}
function Footer() {
  const { s, board, p, t, order } = useStation();
  if (!s.selected.length || s.pending) return null;
  const action = s.selected[0].status === 'PENDING' ? 'start' : 'finish';
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: p.line, backgroundColor: p.paper, padding: 12 }}>
      <View style={{ width: '100%', maxWidth: 660, alignSelf: 'center', gap: 8 }}>
        {!s.review ? (
          <Label tone={p.muted} size={13}>
            {t('multiple')}
          </Label>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <Tap id="cancel-selection" icon="back" label={t('cancel')} iconOnly press={() => board.back()} />
          <View style={{ flex: 1 }}>
            <Action
              testID={s.review ? 'confirm-batch' : 'review-batch'}
              label={`${s.review ? `${order('confirm')} · ${t(action)}` : t('review')} (${s.selected.length})`}
              icon={s.review ? 'check' : 'arrow'}
              onPress={() => (s.review ? void board.confirm() : board.review())}
            />
          </View>
        </View>
      </View>
    </View>
  );
}
function RetryDetails() {
  const { s, t, locale } = useStation();
  const change = s.pending?.change;
  if (!change) return null;
  if (change.kind === 'stock')
    return (
      <Label bold>
        {s.product?.names[locale] || s.product?.name} · {t(change.body.available ? 'turnOn' : 'turnOff')}
      </Label>
    );
  const ids = new Set(change.units.map((u) => u.id));
  const units = s.page?.units.filter((u) => ids.has(u.id)) ?? [];
  return (
    <>
      <Label bold>
        {t(change.action === 'START' ? 'start' : 'finish')} · {units.length} {t('portions')}
      </Label>
      <Cards units={units} review />
    </>
  );
}
function Body({ session }: { session: Session }) {
  const { s, p, t, order, c, wide, board } = useStation();
  const compact = !!(s.product || s.pending || s.review);
  const live = s.filters.view === 'queue';
  const empty = s.stock?.products.length === 0 || s.page?.units.length === 0;
  const more = !!(s.stock?.nextCursor || s.page?.nextCursor);
  const problem =
    s.problem === 'offline'
      ? c.offline
      : s.problem === 'protocol'
        ? c.protocol
        : s.problem === 'limited'
          ? c.limited
          : t('conflict');
  return (
    <ScrollView
      key={
        s.product ? 'reason' : s.review ? 'review' : s.pending ? 'pending' : `${s.active?.id}-${s.filters.view}`
      }
      style={{ flex: 1 }}
      contentContainerStyle={{
        width: '100%',
        alignSelf: 'center',
        maxWidth: compact ? 600 : wide && !s.filters.status ? 1170 : 740,
        padding: wide ? 24 : 14,
        gap: 15,
        paddingBottom: 34,
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      {s.pending ? (
        <Panel>
          {s.busy ? (
            <ActivityIndicator color={p.accent} />
          ) : (
            <>
              <Label tone={p.alert} bold>
                {t('unknown')}
              </Label>
              <RetryDetails />
              <Action
                testID="retry-station"
                icon="refresh"
                label={c.retry}
                onPress={() => void board.retry()}
              />
              <Tap id="station-logout" icon="logout" label={c.signOut} press={session.logout} />
            </>
          )}
        </Panel>
      ) : s.review ? (
        <>
          <Label size={22} bold>
            {t('review')}
          </Label>
          <Cards units={s.selected} review />
        </>
      ) : s.product ? (
        <StockEdit />
      ) : (
        <>
          {s.problem ? (
            <Panel>
              <Label tone={p.alert} testID="board-problem">
                {problem}
              </Label>
              <Tap id="reload" icon="refresh" label={c.refresh} press={() => void board.refresh()} />
            </Panel>
          ) : null}
          {s.success ? (
            <View
              accessibilityRole="alert"
              style={{
                alignItems: 'center',
                backgroundColor: p.tint,
                borderRadius: 13,
                flexDirection: 'row',
                padding: 10,
                gap: 8,
              }}
            >
              <Icon name="check" color={p.accent} />
              <Label tone={p.accent} testID="board-success" bold>
                {t(s.success)}
              </Label>
            </View>
          ) : null}
          {s.active ? (
            <>
              {!s.selected.length ? <Filters /> : null}
              {s.page && !s.problem ? <Queue /> : s.stock && !s.problem ? <Products /> : null}
              {empty && !s.problem ? (
                <View style={{ paddingVertical: 36, alignItems: 'center', gap: 12 }}>
                  <Icon
                    name={live ? 'check' : s.filters.view === 'history' ? 'history' : 'stock'}
                    color={p.accent}
                    size={40}
                  />
                  <Label testID="no-work" bold tone={p.muted}>
                    {!s.filters.search && live ? c.empty : order('noMatch')}
                  </Label>
                </View>
              ) : null}
              {more && !s.selected.length && !s.problem ? (
                <Tap id="load-more" label={order('more')} icon="down" press={() => void board.more()} />
              ) : null}
            </>
          ) : !s.busy && !s.problem ? (
            <Panel>
              <Label tone={p.muted}>{c.noStation}</Label>
            </Panel>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}
export function Kitchen({ board, home, session, locale, select }: Props) {
  const s = useSyncExternalStore(board.subscribe, board.snapshot);
  const { width, fontScale } = useWindowDimensions();
  const wide = width / fontScale >= 810;
  useEffect(() => {
    const timer = setInterval(() => void board.refresh(true), 15000);
    const listener =
      Platform.OS === 'android'
        ? BackHandler.addEventListener('hardwareBackPress', () => {
            board.back();
            return true;
          })
        : undefined;
    return () => {
      clearInterval(timer);
      listener?.remove();
    };
  }, [board]);
  return (
    <StationContext.Provider value={{ board, s, locale, demo: session.demo, wide }}>
      <Surface home={home} session={session} locale={locale} select={select} />
    </StationContext.Provider>
  );
}
function Surface({ home, session, locale, select }: Omit<Props, 'board'>) {
  const { p } = useStation();
  return (
    <View style={{ flex: 1, backgroundColor: p.canvas }}>
      <Top>
        <Language locale={locale} select={select} />
      </Top>
      <Header home={home} session={session} locale={locale} />
      <Body session={session} />
      <Footer />
    </View>
  );
}
