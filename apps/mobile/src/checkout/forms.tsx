import { View, Pressable } from 'react-native';
import { Label, Panel, Tap } from '../orders/components';
import { money } from '../orders/labels';
import { Icon, Action } from '../ui';
import { amount, cashPreview, credit } from './cashier';
import { Amount, Field, Problem, Rule, Verification, line, useTill } from './controls';
import { liveUnits } from './gateway';

export function Payment() {
  const { cashier, s, p, t } = useTill();
  const bill = s.account?.sheet.bills[s.bill];
  if (!bill) return null;
  const value = cashPreview(s),
    transfer = s.mode === 'MIXED' ? amount(s.form.transfer) : 0;
  const exact = Math.max(0, bill.dueLak - transfer);
  return (
    <>
      <Panel>
        <Amount label={`${t('bill')} ${bill.position}`} value={bill.dueLak} bold />
        <View
          style={{
            flexDirection: 'row',
            gap: 5,
            backgroundColor: p.canvas,
            borderRadius: 14,
            padding: 4,
            flexWrap: 'wrap',
          }}
        >
          {(['CASH', 'TRANSFER', 'MIXED'] as const).map((mode) => {
            const selected = mode === s.mode,
              ink = selected ? p.onPrimary : p.accent;
            return (
              <Pressable
                key={mode}
                accessibilityRole="button"
                testID={`method-${mode}`}
                accessibilityState={{ selected }}
                onPress={() => cashier.method(mode)}
                style={{
                  flex: 1,
                  minWidth: 68,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 3,
                  minHeight: 52,
                  padding: 5,
                  borderRadius: 11,
                  backgroundColor: selected ? p.primary : p.canvas,
                }}
              >
                <Icon name={mode === 'CASH' ? 'cash' : mode === 'TRANSFER' ? 'bank' : 'wallet'} color={ink} />
                <Label size={14} bold tone={ink}>
                  {t(mode)}
                </Label>
              </Pressable>
            );
          })}
        </View>
        {s.mode !== 'CASH' ? (
          <>
            <Field numeric name="transfer" label={t('bank')} />
            {s.mode === 'TRANSFER' ? (
              <Tap
                id="exact-transfer"
                icon="check"
                label={`${t('exact')} · ${money(bill.dueLak)}`}
                press={() => cashier.edit({ transfer: String(bill.dueLak) })}
              />
            ) : null}
          </>
        ) : null}
        {s.mode !== 'TRANSFER' ? (
          <>
            <Field numeric name="cash" label={t('tender')} />
            <View style={{ ...line, justifyContent: 'flex-start' }}>
              {exact > 0 ? (
                <Tap
                  id="exact-cash"
                  icon="check"
                  label={t('exact')}
                  press={() => cashier.edit({ cash: String(exact) })}
                />
              ) : null}
              {[50000, 100000, 200000, 500000, 1000000]
                .filter((n) => n > exact)
                .slice(0, 2)
                .map((n) => (
                  <Pressable
                    key={n}
                    accessibilityRole="button"
                    testID={`cash-${n}`}
                    onPress={() => cashier.edit({ cash: String(n) })}
                    style={{
                      paddingHorizontal: 11,
                      minHeight: 48,
                      justifyContent: 'center',
                      borderColor: p.line,
                      borderWidth: 1,
                      borderRadius: 12,
                    }}
                  >
                    <Label size={14} bold tone={p.accent}>
                      {money(n)}
                    </Label>
                  </Pressable>
                ))}
            </View>
          </>
        ) : null}
        {s.mode !== 'CASH' ? <Verification /> : null}
        {value ? (
          <>
            <Rule />
            <Amount label={t('applied')} value={value.appliedLak} />
            <Amount label={t('left')} value={value.remainingLak} />
            {s.mode !== 'TRANSFER' ? (
              <Amount id="local-change" label={t('change')} value={value.changeLak} bold />
            ) : null}
          </>
        ) : null}
      </Panel>
      <Problem />
      <Action
        testID="review-payment"
        icon="arrow"
        label={t('review')}
        onPress={() => void cashier.previewPayment()}
      />
    </>
  );
}
export function Split() {
  const { cashier, s, t, p, locale } = useTill();
  if (!s.account) return null;
  const units = liveUnits(s.account.ticket);
  const sums = Array<number>(s.parts).fill(0);
  units.forEach((u, i) => {
    sums[s.groups[i]] += u.unitPriceLak;
  });
  return (
    <>
      <Panel>
        <Label bold size={18}>
          {t('split')}
        </Label>
        <Label tone={p.muted}>{t('assign')}</Label>
        <View style={{ ...line, justifyContent: 'flex-start' }}>
          {sums.map((total, index) => {
            const selected = s.destination === index;
            return (
              <Pressable
                key={String(index + 1)}
                accessibilityRole="button"
                testID={`group-${index + 1}`}
                accessibilityState={{ selected }}
                onPress={() => cashier.choose(index)}
                style={{
                  flexGrow: 1,
                  minWidth: 100,
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: selected ? p.primary : p.canvas,
                }}
              >
                <Label bold size={14} tone={selected ? p.onPrimary : p.accent}>
                  {t('bill')} {index + 1}
                </Label>
                <Label size={17} bold tone={selected ? p.onPrimary : p.ink}>
                  {money(total)}
                </Label>
              </Pressable>
            );
          })}
        </View>
        {units.length > 2 ? (
          <View style={line}>
            {s.parts < Math.min(999, units.length) ? (
              <Tap id="add-group" label={t('add')} icon="plus" press={() => cashier.resize(s.parts + 1)} />
            ) : null}
            {s.parts > 2 ? (
              <Tap
                id="remove-group"
                label={t('remove')}
                icon="minus"
                press={() => cashier.resize(s.parts - 1)}
              />
            ) : null}
          </View>
        ) : null}
        <Rule />
        {units.map((u, i) => {
          const selected = s.groups[i] === s.destination;
          return (
            <Pressable
              key={u.unitId}
              testID={`assign-${i}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => cashier.assign(i)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                padding: 12,
                gap: 10,
                backgroundColor: selected ? p.tint : p.canvas,
                borderRadius: 12,
              }}
            >
              <View style={{ flex: 1 }}>
                <Label bold>
                  {u.names[locale] || u.name}
                  {u.quantity > 1 ? ` · ${u.ordinal}/${u.quantity}` : ''}
                </Label>
                {u.note ? (
                  <Label size={13} tone={p.muted}>
                    {u.note}
                  </Label>
                ) : null}
                <Label tone={p.muted} size={14}>
                  {money(u.unitPriceLak)}
                </Label>
              </View>
              <Label bold tone={p.accent}>
                {t('bill')} {s.groups[i] + 1}
              </Label>
              <Icon name={selected ? 'check' : 'move'} size={18} color={p.accent} />
            </Pressable>
          );
        })}
      </Panel>
      <Problem />
      <Action
        testID="review-split"
        icon="split"
        label={t('review')}
        onPress={() => void cashier.previewSplit()}
      />
    </>
  );
}

export function Refund() {
  const { cashier, s, p, t } = useTill();
  if (!s.source || s.mode === 'MIXED') return null;
  const maximum = credit(s.source, s.mode);
  const name = s.mode === 'CASH' ? 'cash' : 'transfer';
  return (
    <>
      <Panel>
        <Label bold size={18}>
          {t('refund')} · {t(s.mode)}
        </Label>
        <Amount label={t('credit')} value={maximum} bold />
        <Field numeric name={name} label={t('refund')} />
        <Tap
          id="full-refund"
          icon="check"
          label={t('exact')}
          press={() => cashier.edit({ [name]: String(maximum) })}
        />
        <Field name="reason" label={t('reason')} />
        {s.mode === 'TRANSFER' ? <Verification /> : null}
        <Label tone={p.warning}>{t(s.account?.sheet.status === 'CLOSED' ? 'reversal' : 'correction')}</Label>
      </Panel>
      <Problem />
      <Action
        testID="review-refund"
        label={t('review')}
        icon="arrow"
        onPress={() => cashier.previewRefund()}
      />
    </>
  );
}
