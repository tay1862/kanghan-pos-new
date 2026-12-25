import { Pressable, View } from 'react-native';
import { Label, Panel } from '../orders/components';
import { Action } from '../ui';
import { Amount, Field, Problem, useTill } from './controls';

export function Discount() {
  const { s, cashier, p, t } = useTill();
  if (!s.account) return null;
  return (
    <>
      <Panel>
        <Amount label={t('gross')} value={s.account.sheet.itemSubtotalLak} bold />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['FIXED','PERCENT'] as const).map((mode) => {
            const selected = s.discountMode === mode;
            return (
              <Pressable key={mode} testID={`discount-${mode}`} accessibilityRole="button" accessibilityState={{ selected }}
                onPress={() => cashier.selectDiscount(mode)} style={{
                  minHeight: 48, borderRadius: 12, padding: 8, flex: 1, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: selected ? p.primary : p.canvas
                }}>
                <Label bold tone={selected ? p.onPrimary : p.accent}>{mode === 'FIXED' ? '₭ LAK' : '%'}</Label>
              </Pressable>
            );
          })}
        </View>
        <Field numeric name="discount" label={t(s.discountMode === 'FIXED' ? 'discountAmount' : 'discountPercent')} />
        <Field name="reason" label={t('discountReason')} />
        <Label size={13} tone={p.muted}>{t('discountHint')}</Label>
      </Panel>
      <Problem />
      <Action testID="review-discount" icon="arrow" label={t('review')} onPress={() => cashier.previewDiscount()} />
    </>
  );
}
