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
import { Action, BottomBar, Icon, IconButton, PageHeader } from '../ui';
import type { Board } from './board';
import { Cards, Queue } from './cards';
import { ChimeControl } from './chime-control';
import { StationContext, useStation } from './context';
import { clock } from './labels';
import { Products, StockEdit } from './stock';
import { Filters, Tabs } from './toolbar';

type Props = { home: Home; session: Session; board: Board; locale: Locale; select: (locale: Locale) => void };
function Header({
  home,
  session,
  locale,
  select,
  searchOpen,
  toggleSearch,
}: Omit<Props, 'board'> & {
  searchOpen: boolean;
  toggleSearch: () => void;
}) {
  const { s, p, board, c, order } = useStation();
  const [choose, show] = useState(false);
  const locked = s.selected.length > 0 || !!s.pending || !!s.product;
  const multiple = s.stations.length > 1 && !locked;
  const name = s.active?.name ?? c.work;
  const time = s.page?.asOf ?? s.readAt;
  return (
    <View style={{ backgroundColor: p.paper }}>
      <PageHeader
        titleId="station-switch"
        detail={home.active.locationName}
        language={{ locale, select }}
        start={
          !s.pending ? (
            <IconButton
              id="board-back"
              name="back"
              label={c.back}
              press={() => (choose ? show(false) : board.back())}
            />
          ) : null
        }
        title={
          multiple ? (
            <Pressable
              testID="station-switch"
              accessibilityRole="button"
              accessibilityLabel={`${c.switch} · ${name}`}
              accessibilityState={{ expanded: choose }}
              onPress={() => show(!choose)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 48 }}
            >
              <Label bold size={18}>
                {name}
              </Label>
              <Icon name="down" color={p.accent} size={14} />
            </Pressable>
          ) : (
            name
          )
        }
        end={
          !locked ? (
            <>
              {s.active ? (
                <IconButton
                  id="station-search"
                  name={searchOpen ? 'close' : 'search'}
                  framed
                  label={order(s.filters.view === 'stock' ? 'findFood' : 'findTicket')}
                  selected={searchOpen}
                  press={toggleSearch}
                />
              ) : null}
              {session.inbox && !s.busy ? (
                <IconButton
                  id="station-notices"
                  name="bell"
                  label={[inboxText(locale)('title'), c.unread, home.overview.unreadCount].join(', ')}
                  filled={home.overview.unreadCount > 0}
                  press={() => session.openInbox()}
                />
              ) : null}
            </>
          ) : null
        }
      />
      {choose && multiple ? (
        <ScrollView
          style={{ maxHeight: 180 }}
          contentContainerStyle={{ maxWidth: 730, width: '100%', alignSelf: 'center', paddingHorizontal: 8 }}
          keyboardShouldPersistTaps="handled"
        >
          {s.stations.map((station) => {
            const selected = station.id === s.active?.id;
            return (
              <Pressable
                key={station.id}
                testID={`station-${station.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  show(false);
                  void board.switchStation(station.id);
                }}
                style={{
                  minHeight: 48,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 8,
                  borderRadius: 10,
                  backgroundColor: selected ? p.tint : p.paper,
                }}
              >
                <Icon name="branch" color={p.accent} size={16} />
                <View style={{ flex: 1 }}>
                  <Label bold>{station.name}</Label>
                </View>
                {selected ? <Icon name="check" color={p.accent} size={16} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {s.active && !locked ? <Tabs /> : null}
      {!s.active && !locked && !s.busy && !time && !s.problem ? (
        <View style={{ alignSelf: 'flex-end' }}>
          <IconButton
            id="station-refresh"
            name="refresh"
            label={c.refresh}
            press={() => void board.refresh()}
          />
        </View>
      ) : null}
    </View>
  );
}
function Footer() {
  const { s, board, p, t, order } = useStation();
  if (!s.selected.length || s.pending) return null;
  const action = s.selected[0].status === 'PENDING' ? 'start' : 'finish';
  return (
    <BottomBar>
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
    </BottomBar>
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
function Body({ session, searchOpen }: { session: Session; searchOpen: boolean }) {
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
        s.product
          ? 'reason'
          : s.review
            ? 'review'
            : s.pending
              ? 'pending'
              : `${s.active?.id}-${s.filters.view}`
      }
      style={{ flex: 1, minHeight: 0 }}
      contentContainerStyle={{
        width: '100%',
        alignSelf: 'center',
        maxWidth: compact ? 600 : wide && !s.filters.status ? 1170 : 740,
        padding: wide ? 17 : 12,
        gap: 7,
        paddingBottom: 20,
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
          <Label size={18} bold>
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
          {s.active ? (
            <>
              {!s.selected.length ? <Filters showSearch={searchOpen} /> : null}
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
    <StationContext.Provider value={{ board, s, locale, wide }}>
      <Surface home={home} session={session} locale={locale} select={select} />
    </StationContext.Provider>
  );
}
function Surface({ home, session, locale, select }: Omit<Props, 'board'>) {
  const { p, s, board, c, t } = useStation();
  const [searchOpen, changeSearch] = useState(false);
  const time = s.page?.asOf ?? s.readAt;
  const operations = !s.pending && !s.product && !s.selected.length && !s.review;
  return (
    <View style={{ flex: 1, backgroundColor: p.canvas }}>
      <Header
        home={home}
        session={session}
        locale={locale}
        select={select}
        searchOpen={searchOpen}
        toggleSearch={() => changeSearch(!searchOpen)}
      />
      <Body session={session} searchOpen={searchOpen} />
      {s.active && operations ? (
        <View style={{ borderTopWidth: 1, borderColor: p.line, backgroundColor: p.paper }}>
          <View
            style={{
              width: '100%',
              maxWidth: 740,
              alignSelf: 'center',
              paddingLeft: 12,
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 9,
            }}
          >
            {s.success && !s.problem ? (
              <Label size={13} tone={p.accent} testID="board-success" bold>
                {t(s.success)}
              </Label>
            ) : time ? (
              <Label size={12} tone={p.muted}>
                {t('updated')} {clock(time)}
              </Label>
            ) : (
              <View />
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <ChimeControl key={JSON.stringify([home.identity.userId, home.active.locationId, home.active.role])}
                inbox={session.inbox} locale={locale} />
              {s.busy ? (
                <ActivityIndicator color={p.accent} style={{ width: 48, height: 48 }} />
              ) : (
                <IconButton
                  id="station-refresh"
                  name="refresh"
                  label={c.refresh}
                  press={() => void board.refresh()}
                />
              )}
            </View>
          </View>
        </View>
      ) : null}
      <Footer />
    </View>
  );
}
