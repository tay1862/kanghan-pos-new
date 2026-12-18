import { useEffect, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import { Label, Tap } from '../orders/components';
import { Food } from '../orders/food';
import { number } from '../orders/labels';
import { sampleDish } from '../orders/sample';
import { Icon } from '../ui';
import { batches, compatible, elapsed } from './board';
import { useStation } from './context';
import type { Unit } from './gateway';
import { finished } from './labels';

function Timer({ unit }: { unit: Unit }) {
  const { s, p } = useStation();
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const at = (s.page?.asOf ?? s.readAt) + Math.max(0, now - s.readAt);
  const ink = unit.status === 'PENDING' ? p.warning : p.accent;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Icon name="timer" size={16} color={ink} />
      <Label tone={ink} bold size={14}>
        {elapsed(unit, at)}
      </Label>
    </View>
  );
}
function Portion({ u, review }: { u: Unit; review: boolean }) {
  const { s, p, board, locale, demo, t } = useStation();
  const { width, fontScale } = useWindowDimensions();
  const active = u.status === 'PENDING' || u.status === 'PREPARING';
  const selected = s.selected.includes(u);
  const enabled = selected || !s.selected.length || (compatible(s.selected[0], u) && s.selected.length < 25);
  const dish = demo ? sampleDish(u.name) : undefined;
  const start = u.status === 'PENDING';
  const name = dish?.names[locale] ?? u.name;
  return (
    <View
      testID="portion-row"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        borderTopWidth: 1,
        borderTopColor: p.line,
        paddingVertical: 13,
        paddingHorizontal: 13,
        backgroundColor: selected && !review ? p.tint : p.paper,
      }}
    >
      {width / fontScale >= 365 && !s.selected.length && dish ? <Food id={dish.id} small /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Label bold size={17}>
            {name}
          </Label>
          <Label tone={p.muted} size={12}>
            #{u.ordinal}
          </Label>
        </View>
        {u.note ? (
          <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
            <Icon name="note" size={14} color={p.warning} />
            <Label bold size={14} tone={p.warning}>
              {u.note}
            </Label>
          </View>
        ) : null}
        {active && !start && !review ? <Timer unit={u} /> : null}
        {!active ? (
          <Label size={13} tone={p.muted}>
            {finished(u.finishedAt ?? u.submittedAt)}
          </Label>
        ) : null}
      </View>
      {active && !review ? (
        s.selected.length ? (
          <Pressable
            testID="toggle-unit"
            accessibilityRole="checkbox"
            accessibilityLabel={`${name} · ${u.ordinal}`}
            disabled={!enabled}
            accessibilityState={{ checked: selected, disabled: !enabled }}
            onPress={() => board.toggle(u)}
            style={{
              width: 48,
              height: 48,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: enabled ? 1 : 0.27,
            }}
          >
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 8,
                borderColor: p.accent,
                borderWidth: 2,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: selected ? p.primary : p.paper,
              }}
            >
              {selected ? <Icon color={p.onPrimary} name="check" size={18} /> : null}
            </View>
          </Pressable>
        ) : (
          <Pressable
            testID={start ? 'start' : 'ready'}
            accessibilityRole="button"
            accessibilityLabel={`${t(start ? 'start' : 'finish')} · ${name} · ${u.position} · ${u.ordinal}`}
            onPress={() => void board.single(u)}
            disabled={s.busy || !!s.problem}
            style={({ pressed }) => ({
              maxWidth: '44%',
              minHeight: 46,
              borderRadius: 13,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 12,
              gap: 5,
              flexDirection: 'row',
              backgroundColor: start ? p.sand : p.primary,
              opacity: pressed || s.busy || s.problem ? 0.65 : 1,
            })}
          >
            <Icon name={start ? 'play' : 'check'} size={17} color={start ? p.warning : p.onPrimary} />
            <Label bold size={15} tone={start ? p.warning : p.onPrimary}>
              {t(start ? 'start' : 'finish')}
            </Label>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

function Batch({ rows, review }: { rows: Unit[]; review: boolean }) {
  const { s, p, t, order, board } = useStation();
  const first = rows[0],
    pending = first.status === 'PENDING',
    active = pending || first.status === 'PREPARING';
  const select = active && !s.selected.length && !review;
  return (
    <View
      testID="batch"
      style={{
        backgroundColor: p.paper,
        borderRadius: 18,
        borderColor: p.line,
        borderWidth: 1,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 9,
          paddingHorizontal: 13,
          paddingVertical: 10,
        }}
      >
        <View
          style={{
            backgroundColor: pending ? '#DF942B' : first.status === 'CANCELLED' ? p.alert : p.accent,
            borderRadius: 4,
            width: 4,
            alignSelf: 'stretch',
          }}
        />
        <View style={{ flex: 1 }}>
          <Label size={19} bold>
            {first.position}
          </Label>
          <Label size={13} tone={p.muted}>
            {number(first.ticketNo)} · {rows.length} {t('portions')}
          </Label>
        </View>
        {pending ? <Timer unit={first} /> : null}
        {!active ? (
          <Label bold size={14} tone={first.status === 'READY' ? p.accent : p.alert}>
            {order(first.status === 'READY' ? 'ready' : 'canceled')}
          </Label>
        ) : null}
        {select ? (
          <Tap
            id="select-batch"
            icon="select"
            label={`${t('select')} · ${number(first.ticketNo)}`}
            iconOnly
            press={() => board.selectBatch(rows)}
          />
        ) : null}
      </View>
      {rows.map((u) => (
        <Portion key={u.id} u={u} review={review} />
      ))}
    </View>
  );
}
export function Cards({ units, review = false }: { units: Unit[]; review?: boolean }) {
  return (
    <>
      {batches(units).map(({ id, rows }) => (
        <Batch key={id} rows={rows} review={review} />
      ))}
    </>
  );
}

export function Queue() {
  const { p, c, order, s, wide, board } = useStation();
  const units = s.page?.units ?? [];
  const counts = s.page?.counts;
  const status = s.filters.status;
  const history = s.filters.view === 'history';
  if (history) return <Cards units={units} />;
  return (
    <View style={{ flexDirection: wide && !status ? 'row' : 'column', gap: 18 }}>
      {(['PENDING', 'PREPARING'] as const)
        .filter((phase) => !status || phase === status)
        .map((phase) => {
          const pending = phase === 'PENDING',
            tone = pending ? p.warning : p.accent;
          const total = pending ? counts?.pending : counts?.preparing;
          const rows = units.filter((u) => u.status === phase);
          if (!wide && !rows.length && !status) return null;
          return (
            <View key={phase} style={{ flex: wide && !status ? 1 : undefined, gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 3 }}>
                <Icon name={pending ? 'timer' : 'PRODUCTION'} size={22} color={tone} />
                <Label bold size={18}>
                  {c[phase]}
                </Label>
                <View
                  style={{
                    backgroundColor: pending ? p.sand : p.tint,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 2,
                  }}
                >
                  <Label bold tone={tone} testID={pending ? 'pending-count' : 'preparing-count'}>
                    {total ?? 0}
                  </Label>
                </View>
              </View>
              <Cards units={rows} />
              {rows.length === 0 && units.length > 0 ? (
                <View
                  style={{
                    paddingVertical: 24,
                    gap: 10,
                    alignItems: 'center',
                    backgroundColor: p.paper,
                    borderColor: p.line,
                    borderWidth: 1,
                    borderRadius: 16,
                  }}
                >
                  <Label tone={p.muted}>
                    {s.filters.search
                      ? order('noMatch')
                      : total && s.page?.nextCursor
                        ? order('more')
                        : c.empty}
                  </Label>
                  {total && s.page?.nextCursor ? (
                    <Tap id="more-phase" label={order('more')} icon="down" press={() => void board.more()} />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
    </View>
  );
}
