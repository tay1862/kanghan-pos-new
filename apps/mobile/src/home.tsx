import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, View } from 'react-native';
import { adminLabels } from './admin/labels';
import { Mark } from './art';
import { copy, type Locale } from './copy';
import { inboxText } from './inbox/labels';
import { kitchenText } from './kitchen/labels';
import { Text } from './native-typography';
import { Label, Search } from './orders/components';
import type { Tickets } from './orders/gateway';
import { money, number, problemText, translator } from './orders/labels';
import { printerScope } from './printer/bluetooth';
import { PrinterSettings } from './printer/settings';
import type { Home, Session } from './session';
import {
  Action,
  Badge,
  BottomBar,
  Icon,
  IconButton,
  type IconName,
  Language,
  PageHeader,
  Tab,
  useColors,
} from './ui';

function DockItem({
  id,
  label,
  icon,
  press,
  selected,
  unread = 0,
  accessibilityLabel,
}: {
  id: string;
  label: string;
  icon: IconName;
  press: () => void;
  selected?: boolean;
  unread?: number;
  accessibilityLabel?: string;
}) {
  const p = useColors();
  const color = selected ? p.accent : p.muted;
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      onPress={press}
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 48,
        minHeight: 52,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 3,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View
        style={{
          minWidth: 36,
          minHeight: 25,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 8,
          backgroundColor: selected ? p.tint : 'transparent',
        }}
      >
        <Icon name={icon} color={color} size={17} />
        {unread ? (
          <View
            testID="home-unread-dot"
            style={{
              position: 'absolute',
              width: 6,
              height: 6,
              top: 3,
              right: 6,
              borderRadius: 3,
              backgroundColor: p.primary,
            }}
          />
        ) : null}
      </View>
      <Text
        style={{
          color,
          fontSize: 11,
          lineHeight: 18,
          textAlign: 'center',
          fontWeight: selected ? '700' : '400',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

type Filter = 'all' | 'open' | 'pay';
export function Dashboard({
  home,
  session,
  locale,
  select,
}: {
  home: Home;
  session: Session;
  locale: Locale;
  select: (v: Locale) => void;
}) {
  const p = useColors(),
    t = copy[locale],
    words = translator(locale);
  const desk = session.ordering;
  const { identity, active, overview } = home;
  const { tickets, units, unreadCount } = overview;
  const production = active.role === 'PRODUCTION';
  const stationNames = new Map(
    identity.stations
      .filter((entry) => entry.locationId === active.locationId)
      .map((entry) => [entry.stationId, entry.stationName]),
  );
  const [section, setSection] = useState<'home' | 'tools'>('home');
  const [filter, setFilter] = useState<Filter>('all');
  const [choosing, choose] = useState(false);
  const [summary, saveSummary] = useState<{ page: Tickets; watermark: number }>();
  const { watermark } = overview;
  const state = desk?.snapshot();
  const working = !!state?.busy;
  const tools = section === 'tools';

  useEffect(() => {
    if (!desk) return;
    let current = true;
    void desk
      .dashboardTickets()
      .then((page) => {
        if (current) saveSummary({ page, watermark });
      })
      .catch(() => {
        if (current) saveSummary(undefined);
      });
    return () => {
      current = false;
    };
  }, [desk, watermark]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !tools) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (choosing) choose(false);
      else setSection('home');
      return true;
    });
    return () => listener.remove();
  }, [tools, choosing]);

  const amounts = new Map(summary?.page.tickets.map((row) => [row.id, row]));
  const noDay = !tickets.length && summary?.watermark === watermark && summary.page.businessDay === null;
  const visibleTickets = tickets.filter(
    (row) => filter === 'all' || (filter === 'open' ? row.status === 'OPEN' : row.status !== 'OPEN'),
  );
  const listCount = production ? units.length : tickets.length;
  const truncated = production ? overview.unitsTruncated : overview.ticketsTruncated;
  const rows = production ? units : visibleTickets;
  const roleName = (scope: typeof active) => `${scope.locationName} · ${t[scope.role]}`;
  const multiple = identity.roles.length > 1;
  const openTickets = () => void desk?.tickets();
  const unreadLabel = [inboxText(locale)('title'), `${unreadCount} ${t.unread}`].join(', ');
  return (
    <View testID="dashboard" style={{ flex: 1, backgroundColor: p.canvas }}>
      <PageHeader
        start={
          <View style={{ paddingLeft: 7, paddingRight: 2 }}>
            <Mark size={34} color={p.accent} />
          </View>
        }
        title="Kanghan POS"
        detail={roleName(active)}
        end={
          <IconButton
            id="refresh"
            name="refresh"
            label={t.refresh}
            framed
            disabled={working}
            press={() => void session.refresh()}
          />
        }
      />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{
          width: '100%',
          maxWidth: 690,
          alignSelf: 'center',
          paddingHorizontal: 14,
          paddingTop: 9,
          paddingBottom: 18,
          gap: 8,
        }}
      >
        {working ? <ActivityIndicator color={p.accent} /> : null}
        {state?.problem ? (
          <Text accessibilityRole="alert" style={{ color: p.alert, fontSize: 14, lineHeight: 22 }}>
            {problemText(locale, state.problem)}
          </Text>
        ) : null}
        {tools ? (
          <View testID="workspace-tools" style={{ gap: 12, paddingTop: 5 }}>
            <View style={{ gap: 2 }}>
              <Label bold size={22}>
                {t.tools}
              </Label>
              <Label tone={p.muted}>{identity.displayName}</Label>
            </View>
            {desk?.owner ? (
              <Action
                testID="day-totals"
                secondary
                icon="wallet"
                label={words('closing')}
                onPress={() => void desk.closing()}
              />
            ) : null}
            {desk?.owner ? (
              <Action testID="closed-history-home" secondary icon="history" label={words('closedHistory')}
                onPress={() => void desk.tickets({ status: 'CLOSED' })} />
            ) : null}
            {active.role === 'OWNER' ? (
              <PrinterSettings key={printerScope(home)} scope={printerScope(home)} locale={locale} />
            ) : null}
            {multiple ? (
              <View style={{ borderBottomWidth: 1, borderColor: p.line }}>
                <Pressable
                  testID="scope"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: choosing }}
                  onPress={() => choose(!choosing)}
                  style={{
                    minHeight: 48,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 9,
                  }}
                >
                  <Icon name="branch" color={p.accent} size={19} />
                  <View style={{ flex: 1 }}>
                    <Label bold>{t.switch}</Label>
                  </View>
                  <Icon name="down" color={p.muted} size={16} />
                </Pressable>
                {choosing
                  ? identity.roles.map((entry) => {
                      const selected = entry.role === active.role && entry.locationId === active.locationId;
                      return (
                        <Pressable
                          key={`${entry.locationId}-${entry.role}`}
                          testID={`scope-${entry.locationId}-${entry.role}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => {
                            choose(false);
                            void session.refresh(entry);
                          }}
                          style={{
                            minHeight: 48,
                            gap: 8,
                            alignItems: 'center',
                            flexDirection: 'row',
                            paddingHorizontal: 8,
                            borderRadius: 10,
                            backgroundColor: selected ? p.tint : 'transparent',
                          }}
                        >
                          <Icon name={entry.role} color={p.accent} size={18} />
                          <View style={{ flex: 1 }}>
                            <Label>{roleName(entry)}</Label>
                          </View>
                          {selected ? <Icon name="check" color={p.accent} size={17} /> : null}
                        </Pressable>
                      );
                    })
                  : null}
              </View>
            ) : null}
            <View
              style={{
                borderBottomWidth: 1,
                borderColor: p.line,
                gap: 4,
                flexDirection: 'row',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Label bold>{t.language}</Label>
              <Language locale={locale} select={select} openByDefault />
            </View>
            <Action testID="logout" secondary icon="logout" label={t.signOut} onPress={session.logout} />
          </View>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text
                accessibilityRole="header"
                testID="greeting"
                style={{ flex: 1, color: p.ink, fontSize: 23, lineHeight: 35, fontWeight: '700' }}
              >
                {production ? t.work : t.tickets}
              </Text>
              {noDay ? null : (
                <View style={{ paddingHorizontal: 9, borderRadius: 8, backgroundColor: p.mutedSurface }}>
                  <Label bold size={13} tone={p.muted}>
                    {truncated ? `${listCount}+` : listCount}
                  </Label>
                </View>
              )}
            </View>
            {desk && !noDay ? (
              <>
                <Search label={words('findTicket')} go={(search) => void desk.tickets({ search })} />
                <View
                  accessibilityRole="tablist"
                  style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: p.line }}
                >
                  {(['all', 'open', 'pay'] as const).map((view) => (
                    <Tab
                      key={view}
                      id={`home-filter-${view}`}
                      selected={filter === view}
                      grow
                      label={view === 'all' ? words('all') : view === 'open' ? t.OPEN : t.awaitingPayment}
                      press={() => setFilter(view)}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <View testID="items">
              {rows.length ? (
                rows.map((row) => {
                  const isTicket = 'ticketNo' in row;
                  const data = isTicket ? amounts.get(row.id) : undefined;
                  const verified = data?.version === row.version ? data : undefined;
                  return (
                    <Pressable
                      key={row.id}
                      testID="row"
                      accessibilityRole={desk && isTicket ? 'button' : 'text'}
                      disabled={!desk || !isTicket || working}
                      onPress={() => void desk?.detail(row.id)}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 9,
                        minHeight: 62,
                        borderBottomWidth: 1,
                        borderColor: p.line,
                        paddingVertical: 6,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Label bold size={16}>
                          {row.position}
                        </Label>
                        <Label tone={p.muted} size={12}>
                          {isTicket
                            ? `${number(row.ticketNo)}${verified ? ` · ${verified.portionCount} ${words('count')}` : ''}`
                            : stationNames.get(row.stationId)}
                        </Label>
                      </View>
                      <View style={{ alignItems: 'flex-end', maxWidth: '54%' }}>
                        {verified ? (
                          <Label bold size={15}>
                            {money(verified.itemSubtotalLak)}
                          </Label>
                        ) : null}
                        <Badge
                          text={t[row.status]}
                          gold={row.status === 'BILL_REQUESTED' || row.status === 'PENDING'}
                        />
                      </View>
                    </Pressable>
                  );
                })
              ) : (
                <View style={{ paddingVertical: 23, alignItems: 'center' }}>
                  <Label tone={p.muted}>
                    {noDay
                      ? desk?.owner
                        ? words('noDay')
                        : words('closed')
                      : production && !stationNames.size
                        ? t.noStation
                        : filter === 'all'
                          ? t.empty
                          : words('noMatch')}
                  </Label>
                </View>
              )}
              {truncated ? (
                <View style={{ paddingVertical: 8 }}>
                  <Label size={12} tone={p.muted}>
                    {t.more}
                  </Label>
                </View>
              ) : null}
            </View>
            {state?.outbox?.jobs.length ? (
              <Action
                testID="queue-link"
                label={`${words('orderQueue')} · ${state.outbox.jobs.length}`}
                icon="queue"
                secondary
                onPress={openTickets}
              />
            ) : null}
            {session.hasAdmin || (!production && session.hasKitchen) ? (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', paddingTop: 6 }}>
                {!production && session.hasKitchen ? (
                  <View style={{ flexGrow: 1, flexBasis: 124 }}>
                    <Action
                      testID="open-kitchen"
                      icon="PRODUCTION"
                      label={kitchenText(locale)('open')}
                      secondary
                      disabled={working}
                      onPress={() => session.openKitchen()}
                    />
                  </View>
                ) : null}
                {session.hasAdmin ? (
                  <View style={{ flexGrow: 1, flexBasis: 124 }}>
                    <Action
                      testID="open-admin"
                      icon="OWNER"
                      label={adminLabels[locale].title}
                      secondary
                      disabled={working}
                      onPress={session.openAdmin}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      <BottomBar>
        {!tools && desk && (!noDay || desk.owner) ? (
          <Action
            testID={noDay ? 'day-start' : 'new'}
            label={words(noDay ? 'day' : 'new')}
            icon={noDay ? 'branch' : 'plus'}
            disabled={working}
            onPress={() => (noDay ? void desk.closing() : desk.create())}
          />
        ) : null}
        {!tools && production && session.hasKitchen ? (
          <Action
            testID="open-kitchen"
            icon="PRODUCTION"
            label={kitchenText(locale)('open')}
            onPress={() => session.openKitchen()}
          />
        ) : null}
        <View testID="home-dock" style={{ flexDirection: 'row', gap: 4 }}>
          <DockItem
            id={desk && !tools ? 'tickets' : 'dashboard-home'}
            label={desk ? t.billTab : t.home}
            icon={desk ? 'bill' : 'home'}
            selected={!tools}
            press={desk && !tools ? openTickets : () => setSection('home')}
          />
          {session.inbox ? (
            <DockItem
              id="stat-bell"
              label={inboxText(locale)('title')}
              icon="bell"
              unread={unreadCount}
              press={() => session.openInbox()}
              accessibilityLabel={unreadLabel}
            />
          ) : null}
          <DockItem
            id="more-actions"
            label={t.tools}
            icon="menu"
            selected={tools}
            press={() => setSection(tools ? 'home' : 'tools')}
          />
        </View>
      </BottomBar>
    </View>
  );
}
