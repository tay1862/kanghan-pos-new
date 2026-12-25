import { randomUUID } from 'expo-crypto';
import type { ModifierGroup } from '@kanghan/contracts';
import { View } from 'react-native';
import type { Locale } from '../copy';
import { modifierText } from '../orders/modifier-labels';
import { Button, Field, Label, row } from './controls';

type OptionDraft = { id: string; name: string; priceLak: string };
type GroupDraft = Omit<ModifierGroup, 'minSelections' | 'maxSelections' | 'options'> & {
  minSelections: string;
  maxSelections: string;
  options: OptionDraft[];
};
export type ModifierDraft = GroupDraft[];
export const modifierDraft = (groups: ModifierGroup[]): ModifierDraft => groups.map(group => ({
  ...group, minSelections: String(group.minSelections), maxSelections: String(group.maxSelections),
  options: group.options.map(option => ({ ...option, priceLak: String(option.priceLak) })),
}));
const whole = (value: string) => /^\d+$/.test(value.trim()) ? Number(value) : NaN;
export const modifierInput = (groups: ModifierDraft) => groups.map(group => ({
  ...group, minSelections: whole(group.minSelections), maxSelections: whole(group.maxSelections),
  options: group.options.map(option => ({ ...option, priceLak: whole(option.priceLak) })),
}));

export function ModifierForm({ locale, groups, change, busy }: {
  locale: Locale; groups: ModifierDraft; change: (groups: ModifierDraft) => void; busy: boolean;
}) {
  const t = modifierText(locale);
  const update = (index: number, value: Partial<GroupDraft>) =>
    change(groups.map((g, i) => i === index ? { ...g, ...value } : g));
  const blankOption = () => ({ id: randomUUID(), name: '', priceLak: '0' });
  const title = `${t('groups')} · ${groups.length}`;
  return <View style={{ gap: 12 }}>
    <Label>{title}</Label>
    <Label tone="muted">{t('hint')}</Label>
    {groups.map((g, index) => <View key={g.id} style={{gap: 7, paddingTop: 6}}>
      <Field id={`mod-group-${index}`} label={t('groupName')} value={g.name} change={name => update(index, {name})} max={120} editable={!busy}/>
      <View style={row}>
        <View style={{flex: 1, minWidth: 100}}><Field id={`mod-min-${index}`} label={t('minimum')} value={g.minSelections} change={minSelections => update(index,{minSelections})} max={1} keyboard="number-pad" editable={!busy}/></View>
        <View style={{flex: 1, minWidth: 100}}><Field id={`mod-max-${index}`} label={t('maximum')} value={g.maxSelections} change={maxSelections => update(index,{maxSelections})} max={1} keyboard="number-pad" editable={!busy}/></View>
      </View>
      {g.options.map((o,j) => <View key={o.id} style={{gap: 5}}>
        <Field id={`mod-option-${index}-${j}`} label={t('optionName')} value={o.name} change={name => update(index,{options:g.options.map((old,k)=>k===j?{...old,name}:old)})} max={120} editable={!busy}/>
        <Field id={`mod-price-${index}-${j}`} label={t('extraPrice')} value={o.priceLak} change={priceLak => update(index,{options:g.options.map((old,k)=>k===j?{...old,priceLak}:old)})} max={16} keyboard="number-pad" editable={!busy}/>
        <Button id={`mod-remove-option-${index}-${j}`} label={t('removeOption')} icon="trash" disabled={busy || g.options.length===1} press={()=>update(index,{options:g.options.filter((_,k)=>k!==j)})}/>
      </View>)}
      <View style={row}>
        <Button id={`mod-add-option-${index}`} label={t('addOption')} icon="plus" disabled={busy || g.options.length>=12} press={()=>update(index,{options:[...g.options,blankOption()]})}/>
        <Button id={`mod-remove-group-${index}`} label={t('removeGroup')} icon="trash" disabled={busy} press={()=>change(groups.filter((_,i)=>i!==index))}/>
      </View>
    </View>)}
    <Button id="mod-add-group" label={t('addGroup')} icon="plus" disabled={busy || groups.length>=6} press={()=>change([...groups,{id:randomUUID(),name:'',minSelections:'0',maxSelections:'1',options:[blankOption()]}])}/>
  </View>
}
