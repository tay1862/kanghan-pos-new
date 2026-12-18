import { useState } from 'react';
import { View } from 'react-native';
import { TextInput } from '../native-typography';
import { Label, Panel, Tap } from '../orders/components';
import { Food } from '../orders/food';
import { Action, Badge } from '../ui';
import { useStation } from './context';

export function Products() {
  const { s, board, t, p, demo, wide, locale, order } = useStation();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {s.stock?.products.map((row) => (
        <View
          key={row.id}
          testID="stock-row"
          style={{
            flexBasis: wide ? '48%' : '100%',
            flexGrow: 1,
            backgroundColor: p.paper,
            borderWidth: 1,
            borderColor: p.line,
            borderRadius: 16,
            padding: 13,
            gap: 10,
            flexDirection: 'row',
            alignItems: 'center',
          }}
        >
          {demo ? <Food id={row.id} small /> : null}
          <View style={{ flex: 1, gap: 5 }}>
            <Label size={16} bold>
              {row.names[locale] || row.name}
            </Label>
            <View style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>
              <Badge text={row.available ? t('stockOn') : order('sold')} gold={!row.available} />
            </View>
          </View>
          <View style={{ maxWidth: '40%' }}>
            <Tap
              id={`stock-${row.id}`}
              label={t(row.available ? 'turnOff' : 'turnOn')}
              press={() => board.edit(row)}
              icon={row.available ? 'close' : 'check'}
              warn={row.available}
              solid={!row.available}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
export function StockEdit() {
  const { s, p, t, locale, board, demo, c } = useStation();
  const [reason, write] = useState('');
  const item = s.product;
  if (!item) return null;
  return (
    <Panel>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {demo ? <Food small id={item.id} /> : null}
        <View style={{ flex: 1 }}>
          <Label bold size={21}>
            {item.names[locale] || item.name}
          </Label>
          <Label tone={item.available ? p.alert : p.accent} bold>
            {t(item.available ? 'turnOff' : 'turnOn')}
          </Label>
        </View>
      </View>
      <Label tone={p.muted}>{t('impact')}</Label>
      <Label bold>{t('reason')}</Label>
      <TextInput
        testID="stock-reason"
        accessibilityLabel={t('reason')}
        value={reason}
        placeholder={t('reasonHint')}
        autoCorrect={false}
        onChangeText={write}
        maxLength={250}
        placeholderTextColor={p.muted}
        style={{
          minHeight: 52,
          paddingHorizontal: 13,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: s.problem === 'REASON' ? p.alert : p.line,
          backgroundColor: p.canvas,
          color: p.ink,
          fontSize: 16,
        }}
      />
      {s.problem === 'REASON' ? (
        <Label tone={p.alert} testID="missing-reason">
          {t('reasonHint')}
        </Label>
      ) : null}
      <Action
        testID="save-stock"
        label={t(item.available ? 'turnOff' : 'turnOn')}
        icon="check"
        onPress={() => void board.save(reason)}
      />
      <Action testID="cancel-stock" secondary label={c.back} icon="back" onPress={() => board.back()} />
    </Panel>
  );
}
