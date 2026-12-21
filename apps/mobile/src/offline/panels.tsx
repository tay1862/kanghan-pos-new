import { useEffect, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { amount, count } from '../orders/basket';
import { Label, Panel, Tap, useDesk } from '../orders/components';
import { money, number, type Word } from '../orders/labels';
import { Action, Icon } from '../ui';
import { maxAge } from './storage';

const time = (saved: number) => {
  const d = new Date(saved);
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
};
function age(now: number, saved: number, t: (key: Word) => string) {
  const minutes = Math.floor((now - saved) / 60000);
  if (minutes < 1) return t('now');
  return minutes < 60 ? `${minutes} ${t('minutes')}` : `${Math.floor(minutes / 60)} ${t('hours')}`;
}
const line = { flexDirection: 'row', alignItems: 'center', gap: 9 } as const;
export function LocalStatus() {
  const { desk, s, p, t, c, demo } = useDesk();
  const { width, fontScale } = useWindowDimensions();
  const wide = width / fontScale >= 700;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!s.cachedAt) return;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      desk.expirePages(current);
    };
    tick();
    const expiry = setTimeout(tick, Math.max(1, s.cachedAt + maxAge - Date.now()));
    const timer = setInterval(tick, 30000);
    return () => {
      clearInterval(timer);
      clearTimeout(expiry);
    };
  }, [desk, s.cachedAt]);
  if (!desk.shelf || s.pending) return null;
  const stale = !!(s.cachedAt || s.simulated);
  const trial = demo && ['tickets', 'detail', 'menu', 'cart'].includes(s.page);
  const saving = !!s.saving && !['success', 'tickets'].includes(s.page);
  if (!trial && !stale && !saving && !s.cacheFailed) return null;
  const stamp = s.cachedAt;
  const expired = stamp && (now - stamp >= maxAge || now < stamp - 1000);
  return (
    <View
      style={{
        paddingHorizontal: 14,
        paddingVertical: 6,
        gap: 5,
        borderBottomWidth: 1,
        borderColor: p.line,
        backgroundColor: stale ? p.sand : p.paper,
      }}
    >
      <View style={{ ...line, justifyContent: 'space-between' }}>
        {stale ? (
          <View style={{ ...line, flex: 1 }}>
            <Icon name="offline" color={p.warning} size={20} />
            <View testID="local-copy" style={{ flex: 1 }}>
              <Label size={14} bold tone={p.warning}>
                {s.simulated ? t('offlineMode') : t('snapshot')}
                {stamp && !expired ? ` · ${time(stamp)}` : ''}
              </Label>
              {stamp ? (
                <Label size={13} tone={p.warning}>
                  {expired ? t('noPage') : age(now, stamp, t)}
                </Label>
              ) : null}
            </View>
          </View>
        ) : saving ? (
          <SaveState />
        ) : (
          <View style={{ ...line, flex: 1 }}>
            <Icon name="wifi" color={p.accent} size={18} />
            <Label size={14} bold tone={p.accent}>
              {trial ? t('demo') : t('localError')}
            </Label>
          </View>
        )}
        {stale && saving && wide ? (
          <View style={{ flex: 1 }}>
            <SaveState />
          </View>
        ) : null}
        {trial ? (
          <Tap
            id="demo-connection"
            icon={s.simulated ? 'wifi' : 'offline'}
            label={s.simulated ? t('reconnect') : t('tryOffline')}
            press={() => void desk.toggleConnection()}
          />
        ) : stale && !s.cart.lines.length ? (
          <Tap id="local-refresh" icon="refresh" label={c.refresh} press={() => void desk.refreshPage()} />
        ) : null}
      </View>
      {stale && saving && !wide ? <SaveState /> : null}
      {s.cacheFailed && (trial || stale || saving) ? (
        <Label size={13} tone={p.alert}>
          {t('localError')}
        </Label>
      ) : null}
    </View>
  );
}
function SaveState() {
  const { s, p, t, desk, c } = useDesk();
  if (!s.saving) return null;
  const failed = s.saving === 'failed';
  const ink = failed ? p.alert : p.accent;
  return (
    <View testID="draft-status" accessibilityLiveRegion="polite" style={{ ...line, flexShrink: 1 }}>
      <Icon name={failed ? 'offline' : s.saving === 'saved' ? 'bookmark' : 'timer'} color={ink} size={18} />
      <View style={{ flexShrink: 1 }}>
        <Label bold size={14} tone={ink} testID={`draft-${s.saving}`}>
          {t(s.saving)}
          {s.saving === 'saved' && s.savedAt ? ` · ${time(s.savedAt)}` : ''}
        </Label>
        {!failed ? (
          <Label tone={p.muted} size={13}>
            {t('unsent')}
          </Label>
        ) : null}
      </View>
      {failed ? <Tap id="save-again" label={c.retry} icon="refresh" press={() => desk.saveAgain()} /> : null}
    </View>
  );
}
export function Drafts() {
  const { s, t, locale, desk } = useDesk();
  if (!s.drafts?.length || s.page !== 'tickets') return null;
  return (
    <View testID="draft-list" style={{ gap: 10 }}>
      <View style={line}>
        <Label bold size={19}>
          {t('draft')} · {s.drafts.length}
        </Label>
      </View>
      {s.drafts.map(({ cart, position, no, id, saved, command }) => {
        const names = cart.lines.map((l) => l.product.names[locale] || l.product.name);
        const stamp = new Date(saved);
        const day =
          stamp.toDateString() === new Date().toDateString()
            ? ''
            : `${stamp.getDate()}/${stamp.getMonth() + 1} · `;
        return (
          <Pressable
            key={id}
            testID={`resume-${no}`}
            accessibilityRole="button"
            onPress={() => void desk.detail(id)}
            style={({ pressed }) => ({
              backgroundColor: '#09584A',
              padding: 17,
              borderRadius: 19,
              gap: 10,
              opacity: pressed ? 0.83 : 1,
            })}
          >
            <View style={{ ...line, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <View style={{ ...line, flexShrink: 1 }}>
                <Icon name={command ? 'timer' : 'bookmark'} color="#ffd18b" size={21} />
                <Label tone="#fff" size={18} bold>
                  {position} · {number(no)}
                </Label>
              </View>
              <Label tone="#ffda94" bold size={14}>
                {t(command ? 'uncertain' : 'unsent')}
              </Label>
            </View>
            <Label tone="#d1f3e8" size={14}>
              {names.slice(0, 2).join(' · ')}
              {names.length > 2 ? ` +${names.length - 2}` : ''}
            </Label>
            <View style={{ ...line, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Label tone="#fff" bold size={23}>
                {money(amount(cart))}
              </Label>
              <Label tone="#d1f3e8" size={14}>
                {count(cart)} {t('count')} · {day}
                {time(saved)}
              </Label>
            </View>
            <View
              style={{
                ...line,
                justifyContent: 'space-between',
                paddingTop: 11,
                borderTopWidth: 1,
                borderColor: '#34796c',
              }}
            >
              <Label tone="#ffda94" bold>
                {t(command ? 'uncertain' : 'resume')}
              </Label>
              <Icon name="arrow" size={21} color="#ffda94" />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
export function MissingList() {
  const { s, c, t, desk, p } = useDesk();
  return (
    <Panel>
      <Label tone={p.muted}>{t('noPage')}</Label>
      <Action
        testID="reload"
        label={c.refresh}
        icon="refresh"
        secondary
        onPress={() => void desk.tickets(s.query)}
      />
    </Panel>
  );
}
export function SaveLater() {
  const { desk, t, s } = useDesk();
  if (!desk.shelf || !s.cart.lines.length || s.saving === 'failed') return null;
  return <Tap id="park" label={t('park')} icon="bookmark" press={() => void desk.park()} />;
}
