import { Fragment, useEffect, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from 'react-native';
import { copy, type Locale } from '../copy';
import { clock, finished } from '../kitchen/labels';
import { Label, Panel, Tap } from '../orders/components';
import type { Home, Session } from '../session';
import { Badge, Icon, Language, Top, useColors } from '../ui';
import type { Notice } from './gateway';
import type { Inbox, InboxState } from './inbox';
import { dateLabel, day, inboxText } from './labels';

type Props = { session: Session; home: Home; box: Inbox; locale: Locale; select: (locale: Locale) => void };
const icons = {
  'production.ready': 'STAFF',
  'production.rerouted': 'move',
  'ticket.bill_requested': 'bill',
  'order.submitted': 'basket',
} as const;
function SymbolTile({ row }: { row: Notice }) {
  const p = useColors(),
    bill = row.type === 'ticket.bill_requested';
  return (
    <View
      style={{
        width: 44,
        height: 44,
        borderRadius: 14,
        backgroundColor: bill ? p.sand : p.tint,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icons[row.type]} color={bill ? p.warning : p.accent} size={24} />
    </View>
  );
}
function Detail({ box, home, session, locale, state: s }: Omit<Props, 'select'> & { state: InboxState }) {
  const p = useColors(),
    t = inboxText(locale),
    c = copy[locale];
  const detail = s.detail;
  if (!s.selected)
    return (
      <View style={{ alignItems: 'center', gap: 14, paddingVertical: 38 }}>
        <Icon name="bell" size={30} color={p.accent} />
        <Label tone={p.muted}>{t('pick')}</Label>
      </View>
    );
  if (s.loading) return <ActivityIndicator style={{ padding: 24 }} color={p.accent} />;
  if (!detail)
    return (
      <View style={{ gap: 10 }}>
        <Label tone={p.alert}>{t('unavailable')}</Label>
        <Tap
          id="retry-notice"
          icon="refresh"
          label={c.retry}
          press={() => {
            if (s.selected) void box.select(s.selected);
          }}
        />
      </View>
    );
  return (
    <View testID="notice-detail" style={{ gap: 14 }}>
      {!detail.tickets.length ? <Label tone={p.muted}>{t('restricted')}</Label> : null}
      {detail.tickets.map(({ ticketId, ticketNo, position, stationNames }) => (
        <View key={ticketNo} style={{ gap: 12 }}>
          <View
            style={{
              gap: 4,
              paddingHorizontal: 14,
              paddingVertical: 12,
              backgroundColor: p.canvas,
              borderRadius: 14,
            }}
          >
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 9 }}>
              <Label bold size={19}>
                {position}
              </Label>
              <Label bold tone={p.accent}>
                #{String(ticketNo).padStart(4, '0')}
              </Label>
            </View>
            {stationNames.length ? (
              <Label tone={p.muted} size={14}>
                {stationNames.join(' · ')}
              </Label>
            ) : null}
          </View>
          {ticketId && session.ordering && !home.board ? (
            <Tap
              id="notice-ticket"
              icon="bill"
              label={t('ticket')}
              press={() => session.openNotificationTicket(ticketId)}
            />
          ) : null}
        </View>
      ))}
      {home.active.role === 'PRODUCTION' && session.hasKitchen && detail.tickets.length ? (
        <Tap
          id="notice-queue"
          icon="queue"
          label={t('queue')}
          press={() => {
            session.closeInbox();
            if (!home.board) session.openKitchen();
          }}
        />
      ) : null}
      {s.error === 'read' ? <Label tone={p.alert}>{t('unknown')}</Label> : null}
      {s.reading ? (
        <ActivityIndicator color={p.accent} />
      ) : detail.readAt ? (
        <View testID="notice-read" style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Icon name="check" color={p.accent} size={18} />
          <Label tone={p.muted} size={14}>
            {t('read')} · {finished(detail.readAt)}
          </Label>
        </View>
      ) : (
        <Tap id="mark-read" solid label={t('mark')} icon="check" press={() => void box.acknowledge()} />
      )}
    </View>
  );
}

export function Notifications(props: Props) {
  const { box, session, home, locale, select } = props;
  const p = useColors(),
    c = copy[locale],
    t = inboxText(locale);
  const { width, fontScale } = useWindowDimensions(),
    wide = width / fontScale >= 800;
  const s = useSyncExternalStore(box.subscribe, box.snapshot);
  const count = s.page?.unreadCount ?? home.overview.unreadCount,
    rows = s.page?.notifications ?? [];
  const topic = (row: Notice) => t(row.type);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (box.snapshot().selected) box.collapse();
      else session.closeInbox();
      return true;
    });
    return () => listener.remove();
  }, [box, session]);
  return (
    <View style={{ flex: 1, backgroundColor: p.canvas }}>
      <Top>
        <Language locale={locale} select={select} />
      </Top>
      <View
        style={{
          flex: 1,
          width: '100%',
          maxWidth: 1060,
          alignSelf: 'center',
          padding: wide ? 28 : 14,
          gap: 16,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Tap id="inbox-back" icon="back" label={c.back} iconOnly press={() => session.closeInbox()} />
          <View style={{ flex: 1 }}>
            <Label testID="inbox-title" bold size={24}>
              {t('title')}
            </Label>
            <Label size={13} tone={p.muted}>
              {home.active.locationName} · {c[home.active.role]}
            </Label>
          </View>
          <Tap id="inbox-refresh" icon="refresh" iconOnly label={c.refresh} press={() => void box.refresh()} />
        </View>
        <View style={{ flex: 1, flexDirection: 'row', gap: 20 }}>
          <ScrollView
            key={`${s.unreadOnly}/${s.history.length}`}
            style={{ flex: 1.2 }}
            contentContainerStyle={{ gap: 10, paddingBottom: 14 }}
          >
            <View
              style={{
                flexDirection: 'row',
                borderRadius: 15,
                padding: 4,
                backgroundColor: p.paper,
                borderWidth: 1,
                borderColor: p.line,
              }}
            >
              {[false, true].map((unread) => {
                const selected = unread === s.unreadOnly;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    testID={unread ? 'unread-only' : 'all-notices'}
                    key={String(unread)}
                    onPress={() => void box.list(unread)}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 46,
                      padding: 6,
                      borderRadius: 11,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 7,
                      backgroundColor: selected ? p.primary : p.paper,
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <Label bold tone={selected ? p.onPrimary : p.muted}>
                      {unread ? c.unread : t('all')}
                    </Label>
                    {unread ? (
                      <View style={{ paddingHorizontal: 9, borderRadius: 10, backgroundColor: p.sand }}>
                        <Label testID="inbox-count" bold tone={p.warning} size={14}>
                          {count}
                        </Label>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            {s.storageFailed ? <Label tone={p.warning}>{t('storage')}</Label> : null}
            {s.offline || s.error === 'page' ? (
              <Panel>
                <Label tone={p.alert}>{s.offline ? t('stale') : t('unavailable')}</Label>
                <Tap id="retry-page" icon="refresh" label={c.retry} press={() => void box.refresh()} />
              </Panel>
            ) : null}
            {s.updating || (!s.page && !s.offline) ? (
              <ActivityIndicator style={{ margin: 16 }} color={p.accent} />
            ) : null}
            {s.page && !rows.length && !s.offline && !s.updating ? (
              <Panel>
                <View style={{ gap: 10, paddingVertical: 38, alignItems: 'center' }}>
                  <Icon name={s.unreadOnly ? 'check' : 'bell'} size={32} color={p.accent} />
                  <Label bold testID="inbox-empty" size={17}>
                    {s.history.length ? t('emptyPage') : s.unreadOnly ? t('caught') : t('none')}
                  </Label>
                </View>
              </Panel>
            ) : null}
            {rows.map((row, i) => {
              const date = day(Date.parse(row.occurredAt));
              const selected = row.id === s.selected?.id;
              const read = row.readAt !== null;
              const label = read ? t('read') : c.unread;
              return (
                <Fragment key={row.id}>
                  {!i || date !== day(Date.parse(rows[i - 1].occurredAt)) ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        gap: 10,
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginVertical: 3,
                        flexWrap: 'wrap',
                      }}
                    >
                      <Label size={15} bold tone={p.muted}>
                        {dateLabel(date, locale)}
                      </Label>
                      {!i && !s.offline ? (
                        <Badge
                          gold={session.demo}
                          text={session.demo ? c.demo : s.live ? t('live') : t('polling')}
                        />
                      ) : null}
                    </View>
                  ) : null}
                  <View
                    style={{
                      backgroundColor: p.paper,
                      borderRadius: 17,
                      borderWidth: 1,
                      borderColor: selected ? p.accent : p.line,
                    }}
                  >
                    <Pressable
                      testID="notice-row"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: selected }}
                      accessibilityLabel={[topic(row), finished(row.occurredAt), label].join(', ')}
                      onPress={() => (selected ? box.collapse() : void box.select(row))}
                      style={({ pressed }) => ({
                        padding: 14,
                        alignItems: 'center',
                        flexDirection: 'row',
                        gap: 12,
                        opacity: pressed ? 0.65 : 1,
                      })}
                    >
                      <SymbolTile row={row} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Label size={17} bold={!read} tone={read ? p.muted : p.ink}>
                          {topic(row)}
                        </Label>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
                          <Label size={14} tone={p.muted}>
                            {clock(Date.parse(row.occurredAt)).slice(0, 5)}
                          </Label>
                          <View
                            style={{
                              width: 5,
                              height: 5,
                              borderRadius: 4,
                              backgroundColor: read ? p.line : p.warning,
                            }}
                          />
                          <Label size={13} bold={!read} tone={read ? p.muted : p.warning}>
                            {label}
                          </Label>
                        </View>
                      </View>
                      <Icon
                        name={wide ? 'arrow' : selected ? 'close' : 'down'}
                        color={selected ? p.accent : p.muted}
                        size={17}
                      />
                    </Pressable>
                    {!wide && selected ? (
                      <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
                        <Detail {...props} state={s} />
                      </View>
                    ) : null}
                  </View>
                </Fragment>
              );
            })}
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              {s.history.length ? (
                <Tap
                  id="newer"
                  icon="back"
                  label={t('newer')}
                  press={() => void box.list(s.unreadOnly, s.history.slice(0, -1))}
                />
              ) : null}
              {s.page?.nextCursor ? (
                <Tap
                  id="older"
                  icon="arrow"
                  label={t('older')}
                  press={() => {
                    if (s.page?.nextCursor) void box.list(s.unreadOnly, [...s.history, s.page.nextCursor]);
                  }}
                />
              ) : null}
            </View>
          </ScrollView>
          {wide && rows.length ? (
            <ScrollView style={{ flex: 1 }}>
              <Panel>
                <Label bold size={16} tone={p.accent}>
                  {t('details')}
                </Label>
                {s.selected ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <SymbolTile row={s.selected} />
                    <View style={{ flex: 1 }}>
                      <Label bold size={19}>
                        {topic(s.selected)}
                      </Label>
                      <Label tone={p.muted} size={14}>
                        {finished(s.selected.occurredAt)}
                      </Label>
                    </View>
                  </View>
                ) : null}
                <Detail {...props} state={s} />
              </Panel>
            </ScrollView>
          ) : null}
        </View>
      </View>
    </View>
  );
}
