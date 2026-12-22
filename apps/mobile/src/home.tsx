import { inboxText } from './inbox/labels';
import { adminLabels } from './admin/labels';
import { kitchenText } from './kitchen/labels';
import { translator, problemText } from './orders/labels';
import { useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { copy, type Locale } from './copy';
import { Text } from './native-typography';
import type { Home, Session } from './session';
import { Action, Badge, Icon, Language, Top, useColors } from './ui';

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
  const { width, fontScale } = useWindowDimensions();
  const wide = width / fontScale > 700;
  const [open, expand] = useState(false);
  const { active, identity, overview } = home;
  const t = copy[locale],
    p = useColors();
  const desk = session.ordering,
    labels = translator(locale);
  const waiting = desk?.snapshot().outbox?.jobs.length ?? 0;
  const production = active.role === 'PRODUCTION',
    owner = active.role === 'OWNER';
  const stations = identity.stations.filter((row) => row.locationId === active.locationId);
  const items = production ? overview.units : overview.tickets;
  const truncated = production ? overview.unitsTruncated : overview.ticketsTruncated;
  const label = production ? t.work : t.tickets;
  const multiple = identity.roles.length > 1;
  const scope = (role: typeof active) => `${role.locationName} · ${t[role.role]}`;
  const number = (count: number, extra = false) => String(count) + (extra ? '+' : '');
  const stats = [
    { key: 'bill', name: label, value: number(items.length, truncated) },
    ...(owner
      ? ([
          { key: 'PRODUCTION', name: t.work, value: number(overview.units.length, overview.unitsTruncated) },
        ] as const)
      : []),
    { key: 'bell', name: t.unread, value: number(overview.unreadCount) },
  ] as const;
  return (
    <>
      <Top>
        <Language locale={locale} select={select} />
      </Top>
      <View style={{ width: '100%', maxWidth: 894, padding: wide ? 32 : 16, gap: 18, alignSelf: 'center' }}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
            <Text
              testID="greeting"
              accessibilityRole="header"
              style={{ fontSize: 25, lineHeight: 40, fontWeight: '700', color: p.ink, flexShrink: 1 }}
            >
              {t.welcome}, {identity.displayName}
            </Text>
            {session.demo ? <Badge gold text={t.demo} /> : null}
          </View>
          <Pressable
            testID="scope"
            disabled={!multiple}
            accessibilityRole={multiple ? 'button' : 'text'}
            accessibilityHint={multiple ? t.switch : undefined}
            accessibilityState={multiple ? { expanded: open } : undefined}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 9,
              minHeight: multiple ? 48 : 28,
              alignSelf: 'flex-start',
              maxWidth: '100%',
              paddingHorizontal: multiple ? 12 : 0,
              backgroundColor: multiple ? p.paper : 'transparent',
              borderWidth: multiple ? 1 : 0,
              borderColor: p.line,
              borderRadius: 12,
            }}
            onPress={() => expand(!open)}
          >
            <Icon name="branch" size={19} color={p.accent} />
            <Text style={{ color: p.accent, fontSize: 15, flexShrink: 1, lineHeight: 26, fontWeight: '700' }}>
              {scope(active)}
            </Text>
            {multiple ? <Icon name="down" color={p.accent} size={16} /> : null}
          </Pressable>
          {open ? (
            <View
              style={{
                backgroundColor: p.paper,
                borderRadius: 14,
                borderColor: p.line,
                borderWidth: 1,
                padding: 10,
                gap: 5,
              }}
            >
              <Text style={{ padding: 4, color: p.muted, fontSize: 14, lineHeight: 23 }}>{t.workspace}</Text>
              {identity.roles.map((row) => {
                const current = row.role === active.role && row.locationId === active.locationId;
                const id = `${row.locationId}-${row.role}`;
                return (
                  <Pressable
                    key={id}
                    testID={`scope-${id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: current }}
                    onPress={() => {
                      expand(false);
                      void session.refresh(row);
                    }}
                    style={{
                      flexDirection: 'row',
                      minHeight: 48,
                      backgroundColor: current ? p.tint : 'transparent',
                      alignItems: 'center',
                      padding: 10,
                      borderRadius: 10,
                      gap: 8,
                    }}
                  >
                    <Icon name={row.role} color={p.accent} />
                    <Text style={{ color: p.ink, lineHeight: 25, flex: 1, fontSize: 15 }}>{scope(row)}</Text>
                    {current ? <Icon name="check" color={p.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
        <View
          style={{
            backgroundColor: '#09584A',
            borderRadius: 20,
            flexDirection: 'row',
            flexWrap: 'wrap',
            paddingVertical: 18,
            rowGap: 12,
          }}
        >
          {stats.map((item, i) => (
            <Pressable
              disabled={item.key !== 'bell' || !session.inbox}
              accessibilityRole={item.key === 'bell' && session.inbox ? 'button' : 'text'}
              accessibilityLabel={
                item.key === 'bell'
                  ? [inboxText(locale)('title'), item.name, item.value].join(', ')
                  : undefined
              }
              onPress={() => session.openInbox()}
              key={item.name}
              testID={`stat-${item.key}`}
              style={{
                flex: 1,
                minWidth: 90 * fontScale,
                alignItems: 'center',
                gap: 4,
                borderLeftWidth: i ? 1 : 0,
                borderColor: '#327469',
              }}
            >
              <Icon name={i === 0 && production ? 'PRODUCTION' : item.key} color="#ffd18b" size={22} />
              <Text style={{ color: 'white', fontWeight: '800', fontSize: 30, lineHeight: 37 }}>
                {item.value}
              </Text>
              <Text style={{ color: '#daf6e6', fontSize: 13, lineHeight: 22, textAlign: 'center' }}>
                {item.name}
                {item.key === 'bell' && session.inbox ? '  ›' : ''}
              </Text>
            </Pressable>
          ))}
        </View>
        {session.hasAdmin ? (
          <Action testID="open-admin" label={adminLabels[locale].title} icon="OWNER"
            secondary onPress={session.openAdmin} />
        ) : null}
        {session.hasKitchen ? (
          <Action
            testID="open-kitchen"
            icon="PRODUCTION"
            label={kitchenText(locale)('open')}
            onPress={() => session.openKitchen()}
          />
        ) : null}
        {desk ? (
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flexGrow: 1, flexBasis: 140 }}>
              <Action
                testID="tickets"
                label={labels('board')}
                icon="bill"
                secondary
                onPress={() => void desk.tickets()}
              />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 140 }}>
              <Action testID="new" label={labels('new')} icon="plus" onPress={() => desk.create()} />
            </View>
          </View>
        ) : null}
        {desk && waiting ? (
          <Action
            testID="queue-link"
            label={`${labels('orderQueue')} · ${waiting}`}
            icon="queue"
            onPress={() => void desk.tickets()}
            secondary
          />
        ) : null}
        {desk?.snapshot().problem ? (
          <Text accessibilityRole="alert" style={{ color: p.alert }}>
            {problemText(locale, desk.snapshot().problem ?? '')}
          </Text>
        ) : null}
        <View style={{ gap: 8 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <Text style={{ fontSize: 20, lineHeight: 31, color: p.ink, fontWeight: '700' }}>{label}</Text>
            <Pressable
              testID="refresh"
              accessibilityRole="button"
              onPress={() => void session.refresh()}
              style={{
                minHeight: 44,
                paddingHorizontal: 4,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Icon name="refresh" size={17} color={p.accent} />
              <Text style={{ fontSize: 14, lineHeight: 23, fontWeight: '700', color: p.accent }}>
                {t.refresh}
              </Text>
            </Pressable>
          </View>
          <View
            testID="items"
            style={{
              backgroundColor: p.paper,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: p.line,
              paddingHorizontal: 16,
            }}
          >
            {items.length === 0 ? (
              <Text
                style={{
                  color: p.muted,
                  paddingVertical: 30,
                  lineHeight: 28,
                  fontSize: 16,
                  textAlign: 'center',
                }}
              >
                {production && !stations.length ? t.noStation : t.empty}
              </Text>
            ) : (
              items.map((item, index) => {
                const secondary =
                  'ticketNo' in item
                    ? `#${String(item.ticketNo).padStart(4, '0')}`
                    : stations.find((x) => x.stationId === item.stationId)?.stationName;
                return (
                  <Pressable
                    accessibilityRole={production ? 'text' : 'button'}
                    disabled={production || !desk}
                    onPress={() => void desk?.detail(item.id)}
                    key={item.id}
                    testID="row"
                    style={{
                      flexDirection: 'row',
                      gap: 10,
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      paddingVertical: 13,
                      borderBottomColor: p.line,
                      borderBottomWidth: index === items.length - 1 ? 0 : 1,
                    }}
                  >
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: p.tint,
                      }}
                    >
                      <Icon name={production ? 'PRODUCTION' : 'bill'} color={p.accent} />
                    </View>
                    <View style={{ flexGrow: 1, flexBasis: 84 }}>
                      <Text style={{ color: p.ink, fontSize: 16, lineHeight: 26, fontWeight: '700' }}>
                        {item.position}
                      </Text>
                      <Text style={{ color: p.muted, fontSize: 14, lineHeight: 22 }}>{secondary}</Text>
                    </View>
                    <Badge
                      text={t[item.status]}
                      gold={item.status === 'BILL_REQUESTED' || item.status === 'PENDING'}
                    />
                  </Pressable>
                );
              })
            )}
          </View>
          {truncated ? <Text style={{ color: p.muted, lineHeight: 23 }}>{t.more}</Text> : null}
        </View>
        <Action testID="logout" secondary icon="logout" label={t.signOut} onPress={session.logout} />
      </View>
    </>
  );
}
