import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Label } from '../orders/components';
import { number } from '../orders/labels';
import { Icon, IconButton } from '../ui';
import { batches, compatible, elapsed } from './board';
import { useStation } from './context';
import type { Unit } from './gateway';
import { clock, finished } from './labels';

const activeUnit = (unit: Unit) => unit.status === 'PENDING' || unit.status === 'PREPARING';

function Portion({ unit, review, now }: { unit: Unit; review: boolean; now: number }) {
  const { s, p, board, t, c, order } = useStation();
  const active = activeUnit(unit),
    start = unit.status === 'PENDING';
  const selected = s.selected.includes(unit);
  const choosing = s.selected.length > 0;
  const available = selected || !choosing || (s.selected.length < 25 && compatible(s.selected[0], unit));
  const ordinal = String(unit.batchOrdinal ?? unit.ordinal).padStart(2, '0');
  const action = t(start ? 'start' : 'finish');
  const label = `${action} · ${unit.position} · ${unit.name} · ${ordinal}`;
  const paused = s.busy || !!s.problem;
  return (
    <View
      testID="portion-row"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 7,
        minHeight: 59,
        borderTopWidth: 1,
        borderColor: p.line,
        backgroundColor: selected && !review ? p.tint : p.canvas,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <Label bold size={15}>
            {unit.name}
          </Label>
          <View style={{ backgroundColor: p.mutedSurface, borderRadius: 5, paddingHorizontal: 5 }}>
            <Label size={12} bold tone={p.muted} testID={`portion-label-${unit.id}`}>
              {ordinal}
            </Label>
          </View>
        </View>
        {unit.modifierLabels?.length ? <Label bold size={14} tone={p.warning}>{unit.modifierLabels.join('\n')}</Label> : null}
        {unit.note ? (
          <View
            style={{
              alignSelf: 'flex-start',
              maxWidth: '100%',
              backgroundColor: p.sand,
              borderRadius: 6,
              paddingHorizontal: 5,
            }}
          >
            <Label bold size={14} tone={p.warning}>
              {unit.note}
            </Label>
          </View>
        ) : null}
        <Label size={12} tone={active && start ? p.warning : p.muted}>
          {active
            ? `${c[unit.status as 'PENDING' | 'PREPARING']} · ${elapsed(unit, now)}`
            : `${order(unit.status === 'READY' ? 'ready' : 'canceled')} · ${finished(unit.finishedAt ?? unit.submittedAt)}`}
        </Label>
      </View>
      {active && !review ? (
        choosing ? (
          <Pressable
            testID="toggle-unit"
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected, disabled: !available || paused }}
            accessibilityLabel={`${unit.name} · ${ordinal}`}
            disabled={!available || paused}
            onPress={() => board.toggle(unit)}
            style={{
              alignItems: 'center',
              justifyContent: 'center',
              width: 48,
              minHeight: 48,
              opacity: available ? 1 : 0.4,
            }}
          >
            <View
              style={{
                width: 26,
                height: 26,
                borderWidth: 1,
                borderColor: p.line,
                backgroundColor: selected ? p.primary : p.paper,
                borderRadius: 7,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {selected ? <Icon name="check" color={p.onPrimary} size={16} /> : null}
            </View>
          </Pressable>
        ) : (
          <Pressable
            testID={start ? 'start' : 'ready'}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: paused }}
            disabled={paused}
            onPress={() => void board.single(unit)}
            style={({ pressed }) => ({
              minWidth: 60,
              maxWidth: '42%',
              minHeight: 48,
              justifyContent: 'center',
              alignItems: 'center',
              flexDirection: 'row',
              gap: 4,
              paddingVertical: 5,
              paddingHorizontal: 6,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: start ? p.line : p.primary,
              backgroundColor: start ? p.mutedSurface : p.primary,
              opacity: paused || pressed ? 0.65 : 1,
            })}
          >
            <Icon name={start ? 'play' : 'check'} size={15} color={start ? p.accent : p.onPrimary} />
            <Label size={13} bold tone={start ? p.ink : p.onPrimary}>
              {action}
            </Label>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

function Batch({ rows, review, now }: { rows: Unit[]; review: boolean; now: number }) {
  const { s, p, t, c, board } = useStation();
  const first = rows[0];
  const waiting = rows.filter((row) => row.status === 'PENDING');
  // Header clock uses the oldest waiting portion. Preparation clocks stay on the individual rows.
  const oldest = waiting.reduce<Unit | undefined>(
    (prior, row) => (!prior || row.submittedAt < prior.submittedAt ? row : prior),
    undefined,
  );
  const selection = waiting.length ? waiting : rows.filter(activeUnit);
  return (
    <View
      testID="batch"
      style={{
        borderBottomWidth: 1,
        borderColor: p.line,
        paddingVertical: 4,
        paddingHorizontal: 2,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 4, gap: 5 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Label size={18} bold>
            {first.position}
          </Label>
          <Label size={12} tone={p.muted}>
            {number(first.ticketNo)} · {clock(Date.parse(first.submittedAt))}
          </Label>
        </View>
        {oldest && !review ? (
          <View
            accessible
            accessibilityLabel={`${c.PENDING} · ${elapsed(oldest, now)}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 7,
              backgroundColor: p.sand,
            }}
          >
            <Icon name="timer" size={15} color={p.warning} />
            <Label bold size={14} tone={p.warning}>
              {elapsed(oldest, now)}
            </Label>
          </View>
        ) : null}
        {selection.length > 0 && !s.selected.length && !review ? (
          <IconButton
            id="select-batch"
            name="select"
            disabled={s.busy || !!s.problem}
            label={`${t('select')} · ${number(first.ticketNo)} · ${selection.length}`}
            press={() => board.selectBatch(selection)}
          />
        ) : null}
      </View>
      {rows.map((unit) => (
        <Portion key={unit.id} unit={unit} review={review} now={now} />
      ))}
    </View>
  );
}

export function Cards({ units, review = false }: { units: Unit[]; review?: boolean }) {
  const { s } = useStation();
  const [now, tick] = useState(Date.now);
  const ticking = !review && units.some(activeUnit);
  useEffect(() => {
    if (!ticking) return;
    tick(Date.now());
    const id = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const actual = (s.page?.asOf ?? s.readAt) + Math.max(0, now - s.readAt);
  return (
    <View style={{ gap: 8 }}>
      {batches(units).map(({ id, rows }) => (
        <Batch key={id} rows={rows} review={review} now={actual} />
      ))}
    </View>
  );
}

export function Queue() {
  const { s } = useStation();
  return <Cards units={s.page?.units ?? []} />;
}
