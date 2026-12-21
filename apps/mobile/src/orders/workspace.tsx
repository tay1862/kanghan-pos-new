import { QueuePanel } from '../offline/queue-panel';
import { LocalStatus, SaveLater } from '../offline/panels';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  View,
  useWindowDimensions,
} from 'react-native';
import type { Locale } from '../copy';
import { Dashboard } from '../home';
import type { Home, Session } from '../session';
import { Action, Badge, Icon, Language, Top } from '../ui';
import { amount, count } from './basket';
import { Context, Label, Panel, Tap, useDesk } from './components';
import type { Desk } from './desk';
import { money, number, problemText } from './labels';
import { CartFooter, CartLines, Catalog } from './menu';
import { Entry, Ticket, TicketList } from './tickets';

function Confirm() {
  const { desk, s, p, t, c } = useDesk();
  const change = s.confirm,
    ticket = s.ticket;
  if (!change || !ticket) return null;
  return (
    <>
      <Panel>
        <Label bold size={18}>
          {ticket.position} · {number(ticket.ticketNo)}
        </Label>
        {change.kind === 'merge' && s.target ? (
          <>
            <Label>
              {money(ticket.itemSubtotalLak)} → {s.target.position} · {number(s.target.ticketNo)} ·{' '}
              {money(s.target.itemSubtotalLak)}
            </Label>
            <Label bold size={19}>
              {t('subtotal')} · {money(ticket.itemSubtotalLak + s.target.itemSubtotalLak)}
            </Label>
            <Label tone={p.alert}>{t('irreversible')}</Label>
          </>
        ) : change.kind === 'void' ? (
          <>
            <Label tone={p.alert}>
              {s.unit?.name} · −{money(s.unit?.unitPriceLak ?? 0)}
            </Label>
            <Label>{change.body.reason}</Label>
          </>
        ) : change.kind === 'bill' ? (
          <>
            <Label size={19} bold>
              {money(ticket.itemSubtotalLak)}
            </Label>
            <Label>{t('notify')}</Label>
          </>
        ) : (
          <Label bold size={19} tone={p.accent}>
            {t('total')} ({count(s.cart)}) · {money(amount(s.cart))}
          </Label>
        )}
      </Panel>
      {change.kind === 'send' ? <CartLines readonly /> : null}
      {!s.problem ? (
        <Action
          testID="confirm"
          icon={change.kind === 'send' ? 'send' : 'check'}
          label={
            change.kind === 'send'
              ? t('order')
              : `${t('confirm')} · ${t(change.kind === 'create' ? 'new' : change.kind)}`
          }
          onPress={() => void desk.confirm()}
        />
      ) : null}
      <Action testID="revise" icon="back" secondary label={c.back} onPress={() => desk.back()} />
    </>
  );
}

function Content() {
  const { desk, s, p, t, c } = useDesk();
  const { page, success } = s;
  switch (page) {
    case 'tickets':
    case 'merge':
      return (
        <>
          {page === 'tickets' ? <QueuePanel /> : null}
          <TicketList />
        </>
      );
    case 'queueReview':
      return (
        <>
          <View style={{ backgroundColor: p.sand, borderRadius: 16, padding: 16, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="timer" color={p.warning} />
              <Label bold size={18} tone={p.warning}>
                {t('queueWaiting')}
              </Label>
            </View>
            <Label tone={p.warning}>{t('queueHint')}</Label>
          </View>
          <CartLines readonly />
          <Panel>
            <Label bold size={19} tone={p.accent}>
              {t('total')} ({count(s.cart)}) · {money(amount(s.cart))}
            </Label>
            <Action
              testID="queue-confirm"
              icon="queue"
              label={t('queueOrder')}
              onPress={() => void desk.enqueue()}
            />
            <Tap id="queue-back" icon="back" label={c.back} press={() => desk.back()} />
          </Panel>
        </>
      );
    case 'new':
    case 'move':
    case 'void':
    case 'day':
      return <Entry />;
    case 'detail':
      return <Ticket />;
    case 'cart':
      return (
        <>
          <CartLines readonly={!s.ticket} />
          {s.cart.lines.length && s.ticket ? (
            <Tap id="continue" label={t('stay')} icon="plus" press={() => desk.back()} />
          ) : null}
          {!s.ticket ? (
            <Tap id="remove-draft" icon="trash" warn label={t('removeDraft')} press={() => desk.home()} />
          ) : null}
          <CartFooter />
        </>
      );
    case 'confirm':
      return <Confirm />;
    case 'discard':
      return (
        <Panel>
          <Label size={19} bold>
            {t('cart')} · {count(s.cart)} · {money(amount(s.cart))}
          </Label>
          <SaveLater />
          <Action testID="keep" label={t('stay')} icon="basket" onPress={() => desk.back()} />
          <Tap id="discard" label={t('discard')} warn icon="trash" press={() => desk.discard()} />
        </Panel>
      );
    case 'success':
      return (
        <View testID="success" style={{ gap: 16, paddingTop: 32 }}>
          <Panel>
            <View style={{ alignItems: 'center', paddingVertical: 18, gap: 12 }}>
              <View
                style={{
                  width: 76,
                  height: 76,
                  borderRadius: 38,
                  backgroundColor: p.tint,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="check" size={39} color={p.accent} />
              </View>
              <Label bold size={23}>
                {success?.action === 'send' ? t('sent') : t('success')}
              </Label>
              {success?.action === 'send' ? (
                <Label size={17}>
                  {s.ticket?.position} · {number(s.ticket?.ticketNo ?? 0)}
                </Label>
              ) : null}
              {success?.receipt.amount !== undefined ? (
                <Label bold size={25} tone={p.accent}>
                  {money(success.receipt.amount)}
                </Label>
              ) : null}
            </View>
            <Action
              testID="follow"
              label={
                success?.action === 'create'
                  ? t('addFood')
                  : success?.action === 'day'
                    ? t('board')
                    : t('follow')
              }
              icon="arrow"
              onPress={() => void desk.follow()}
            />
            {success?.receipt.ticket ? (
              <Tap id="all-tickets" label={t('board')} icon="bill" press={() => void desk.tickets()} />
            ) : null}
            <Tap id="return" label={c.back} icon="home" iconOnly press={() => desk.home()} />
          </Panel>
        </View>
      );
    default:
      return null;
  }
}
function Layout({ home, session, select }: { home: Home; session: Session; select: (v: Locale) => void }) {
  const { width, fontScale } = useWindowDimensions();
  const { p, desk, s, locale, t, c, demo } = useDesk();
  const { page, ticket } = s;
  const wide = width >= 900 && width / fontScale >= 790;
  const busy = s.busy;
  const list = useRef<ScrollViewInstance>(null);
  const latestReceipt = s.outbox?.sent[0]?.batch;
  useEffect(() => {
    if (page === 'tickets' && latestReceipt) list.current?.scrollTo({ y: 0, animated: false });
  }, [page, latestReceipt]);
  const title =
    page === 'tickets'
      ? t('board')
      : page === 'home'
        ? c.welcome
        : page === 'discard'
          ? t('cart')
          : page === 'confirm' && s.confirm?.kind === 'send'
            ? t('review')
            : t(page);
  const scope =
    ticket && !['new', 'day', 'tickets', 'success'].includes(page)
      ? `${ticket.position} · ${number(ticket.ticketNo)}`
      : s.record && page !== 'tickets'
        ? `${s.record.position} · ${number(s.record.no)}`
        : home.active.locationName;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page === 'home') return false;
      desk.back();
      return true;
    });
    return () => listener.remove();
  }, [desk, page]);
  if (page === 'home')
    return (
      <ScrollView style={{ flex: 1, backgroundColor: p.canvas }} contentContainerStyle={{ flexGrow: 1 }}>
        <Dashboard home={home} session={session} locale={locale} select={select} />
        {busy ? <ActivityIndicator color={p.accent} /> : null}
      </ScrollView>
    );
  return (
    <View style={{ flex: 1, backgroundColor: p.canvas }}>
      <Top>
        <Language locale={locale} select={select} />
      </Top>
      <View style={{ flex: 1, width: '100%', maxWidth: 1300, alignSelf: 'center' }}>
        <View
          style={{
            backgroundColor: p.paper,
            paddingHorizontal: 8,
            paddingVertical: 9,
            borderBottomWidth: 1,
            borderColor: p.line,
            flexDirection: 'row',
            gap: 8,
            alignItems: 'center',
          }}
        >
          <Tap id="back" icon="back" label={c.back} iconOnly press={() => desk.back()} />
          <View style={{ flex: 1 }}>
            <Label size={20} bold>
              {title}
            </Label>
            <Label size={13} tone={p.muted}>
              {scope}
            </Label>
          </View>
          {demo ? <Badge text={c.demo} gold /> : null}
          <Tap id="home" icon="home" iconOnly label={c.welcome} press={() => desk.home()} />
        </View>
        <LocalStatus />
        {busy ? <ActivityIndicator color={p.accent} style={{ paddingVertical: 4 }} /> : null}
        {s.pending && s.problem ? (
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16 }}>
            <Panel>
              <Label tone={p.alert} bold>
                {t('unknown')}
              </Label>
              <Label>{s.pending.key}</Label>
              <Action
                testID="retry-write"
                icon="refresh"
                label={s.simulated ? t('reconnect') : c.retry}
                onPress={() => void desk.retry()}
              />
              <Tap id="sign-out" icon="logout" label={c.signOut} press={session.logout} />
            </Panel>
          </ScrollView>
        ) : (
          <>
            {s.problem || s.needsReview ? (
              <View accessibilityRole="alert" style={{ padding: 12, backgroundColor: p.sand, gap: 5 }}>
                <Label tone={p.warning}>
                  {problemText(locale, s.problem ?? 'PRICE_CHANGED', s.needsReview)}
                </Label>
                {s.needsReview ? (
                  <Tap id="reprice" icon="refresh" label={c.refresh} press={() => void desk.review()} />
                ) : null}
              </View>
            ) : null}
            {page === 'menu' ? (
              <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column' }}>
                <Catalog />
                {wide ? (
                  <View
                    style={{
                      width: 366,
                      borderLeftWidth: 1,
                      borderColor: p.line,
                      backgroundColor: p.paper,
                      padding: 16,
                      gap: 12,
                    }}
                  >
                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                      <Icon name="basket" color={p.accent} />
                      <Label size={19} bold>
                        {t('cart')} · {count(s.cart)}
                      </Label>
                    </View>
                    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
                      <CartLines />
                    </ScrollView>
                    {s.cart.lines.length ? <CartFooter /> : null}
                  </View>
                ) : s.cart.lines.length ? (
                  <View
                    style={{ padding: 12, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.paper }}
                  >
                    <CartFooter compact />
                  </View>
                ) : null}
              </View>
            ) : (
              <ScrollView
                ref={list}
                key={page}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                  width: '100%',
                  maxWidth: 670,
                  padding: 15,
                  gap: 13,
                  alignSelf: 'center',
                }}
              >
                <Content />
              </ScrollView>
            )}
          </>
        )}
      </View>
    </View>
  );
}
type Props = { home: Home; session: Session; desk: Desk; locale: Locale; select: (v: Locale) => void };
export function Workspace({ home, session, desk, locale, select }: Props) {
  const s = useSyncExternalStore(desk.subscribe, desk.snapshot);
  return (
    <Context.Provider
      value={{ desk, s, locale, demo: session.demo, checkout: desk.owner ? session.openCheckout : undefined }}
    >
      <Layout home={home} session={session} select={select} />
    </Context.Provider>
  );
}
