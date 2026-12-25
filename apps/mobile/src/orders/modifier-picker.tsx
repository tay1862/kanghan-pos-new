import { type MenuProduct, type ModifierSelection, modifiedPrice, resolveModifiers } from '@kanghan/contracts';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '../admin/controls';
import { copy, type Locale } from '../copy';
import { useColors } from '../ui';
import { Label } from './components';
import { money } from './labels';
import { modifierText } from './modifier-labels';

export function ModifierPicker({ product, locale, initial = [], confirm, cancel }: {
  product: MenuProduct;
  locale: Locale;
  initial?: ModifierSelection;
  confirm: (selection: ModifierSelection) => void;
  cancel: () => void;
}) {
  const p = useColors();
  const t = modifierText(locale);
  const groups = product.modifierGroups ?? [];
  const [chosen,setChosen] = useState(initial.filter(s => groups.some(g => g.id===s.groupId && g.options.some(o => o.id===s.optionId))));
  const snapshot = resolveModifiers(groups, chosen);
  const amount = snapshot !== null ? modifiedPrice(product.priceLak,snapshot) : null;
  return <View style={{ borderWidth: 1, borderColor: p.line, borderRadius: 12, padding: 10, gap: 8 }}>
    <Label bold>{product.names[locale] || product.name} · {t('select')}</Label>
    {groups.map(g => <View key={g.id} style={{gap: 4}}>
      <Label bold>{g.name} · {g.minSelections}–{g.maxSelections}</Label>
      {g.options.map(o => {
        const selected=chosen.some(s=>s.groupId===g.id&&s.optionId===o.id);
        const atMax=chosen.filter(s=>s.groupId===g.id).length>=g.maxSelections;
        const disabled=!selected && atMax && g.maxSelections!==1;
        return <Pressable key={o.id} testID={`choose-${g.id}-${o.id}`} accessibilityRole="checkbox"
          accessibilityState={{checked:selected,disabled}}
          disabled={disabled}
          onPress={()=>setChosen(old=>selected?old.filter(s=>s.groupId!==g.id||s.optionId!==o.id)
            :[...old.filter(s=>g.maxSelections!==1||s.groupId!==g.id),{groupId:g.id,optionId:o.id}])}
          style={{minHeight:48,borderRadius:9,padding:8,backgroundColor:selected?p.tint:p.mutedSurface,opacity:disabled?0.5:1}}>
          <Label bold={selected}>{selected?'✓ ':''}{o.name}{o.priceLak ? ` + ${money(o.priceLak)}`:''}</Label>
        </Pressable>;
      })}
    </View>)}
    {amount===null?<Label tone={p.warning}>{t('invalid')}</Label>:<Label bold>{money(amount)}</Label>}
    <Button id="mod-confirm" label={t('confirm')} disabled={amount===null} primary press={()=>confirm(chosen)}/>
    <Button id="mod-cancel" label={copy[locale].back} press={cancel}/>
  </View>;
}
