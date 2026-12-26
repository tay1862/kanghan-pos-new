import { createContext, useContext } from 'react';
import { View, Pressable } from 'react-native';
import { copy, type Locale } from '../copy';
import { TextInput } from '../native-typography';
import { Label } from '../orders/components';
import { money } from '../orders/labels';
import { Icon, useColors } from '../ui';
import type { Cashier, CashierState } from './cashier';
import { cashText, errorText } from './labels';

export const TillContext = createContext<{
  cashier: Cashier; s: CashierState; locale: Locale; printerScope: string;
} | null>(null);
export function useTill() {
  const ctx = useContext(TillContext),
    p = useColors();
  if (!ctx) throw new Error('Missing checkout');
  return { ...ctx, p, c: copy[ctx.locale], t: cashText(ctx.locale) };
}
export const line = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  flexWrap: 'wrap',
} as const;

export function Amount({
  label,
  value,
  bold = false,
  id,
  tone,
}: {
  label: string;
  value: number;
  bold?: boolean;
  id?: string;
  tone?: string;
}) {
  const p = useColors();
  return (
    <View style={line}>
      <Label size={bold ? 16 : 14} tone={tone ?? (bold ? p.ink : p.muted)} bold={bold}>
        {label}
      </Label>
      <Label bold size={bold ? 20 : 15} tone={tone ?? (bold ? p.accent : p.ink)} testID={id}>
        {money(value)}
      </Label>
    </View>
  );
}
export function Rule() {
  return <View style={{ backgroundColor: useColors().line, height: 1 }} />;
}
export function Problem() {
  const { s, locale, p } = useTill();
  return s.error ? (
    <View
      testID="cash-error"
      accessibilityRole="alert"
      style={{ backgroundColor: p.sand, borderRadius: 12, padding: 12 }}
    >
      <Label tone={p.warning} bold>
        {errorText(locale, s.error)}
      </Label>
    </View>
  ) : null;
}
export function Field({
  name,
  label,
  numeric = false,
}: {
  name: 'cash' | 'transfer' | 'reference' | 'reason' | 'discount';
  label: string;
  numeric?: boolean;
}) {
  const { cashier, s, p } = useTill();
  return (
    <View style={{ gap: 6 }}>
      <Label bold>{label}</Label>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          borderWidth: 1,
          borderColor: p.line,
          borderRadius: 13,
          backgroundColor: p.mutedSurface,
          paddingHorizontal: 13,
        }}
      >
        <TextInput
          testID={`input-${name}`}
          value={s.form[name]}
          accessibilityLabel={label}
          editable={!s.busy}
          autoCorrect={false}
          autoCapitalize={name === 'reference' ? 'characters' : 'none'}
          keyboardType={numeric ? (name === 'discount' && s.discountMode === 'PERCENT' ? 'decimal-pad' : 'number-pad') : 'default'}
          placeholder={numeric ? '0' : undefined}
          placeholderTextColor={p.muted}
          maxLength={name === 'reason' ? 250 : name === 'reference' ? 80 : 24}
          style={{
            color: p.ink,
            fontSize: numeric ? 24 : 16,
            fontWeight: numeric ? '700' : '400',
            flex: 1,
            minWidth: 0,
            minHeight: 54,
            paddingVertical: 8,
          }}
          onChangeText={(text) => cashier.edit({ [name]: text })}
        />
        {numeric ? (
          <Label size={19} bold tone={p.accent}>
            ₭
          </Label>
        ) : null}
      </View>
    </View>
  );
}
export function Verification() {
  const { s, p, t, cashier } = useTill(),
    chosen = s.form.checked;
  const label = t(s.stage === 'refund' ? 'sent' : 'verified');
  return (
    <>
      <Field name="reference" label={t('reference')} />
      <Pressable
        testID="verified"
        accessibilityRole="checkbox"
        aria-checked={chosen}
        accessibilityLabel={label}
        onPress={() => cashier.edit({ checked: !chosen })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 50 }}
      >
        <View
          style={{
            width: 25,
            height: 25,
            borderRadius: 7,
            borderWidth: 1,
            borderColor: p.accent,
            backgroundColor: chosen ? p.primary : p.paper,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {chosen ? <Icon name="check" color={p.onPrimary} size={19} /> : null}
        </View>
        <Label bold tone={p.accent}>
          {label}
        </Label>
      </Pressable>
      <Label size={13} tone={p.muted}>
        {t('manual')}
      </Label>
    </>
  );
}
