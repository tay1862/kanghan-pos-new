import { expect, test } from 'bun:test';
import { modifierGroups, modifiedPrice, resolveModifiers, validModifierPrices } from './modifiers';
import { submitOrderInput } from './orders';

const groups = modifierGroups.parse([
  {id:'spice',name:'ລົດຊາດ',minSelections:1,maxSelections:1,options:[
    {id:'mild',name:'ບໍ່ເຜັດ',priceLak:0},{id:'hot',name:'ເຜັດ',priceLak:0}]},
  {id:'extras',name:'ເພີ່ມ',minSelections:0,maxSelections:2,options:[
    {id:'egg',name:'ໄຂ່',priceLak:5000},{id:'sauce',name:'ແຈ່ວ',priceLak:1000}]},
]);
test('required, optional, single and multiple selections are dish-local and charged once',()=>{
  expect(resolveModifiers(groups,[])).toBeNull();
  expect(resolveModifiers(groups,[{groupId:'spice',optionId:'mild'},{groupId:'spice',optionId:'hot'}])).toBeNull();
  expect(resolveModifiers(groups,[{groupId:'spice',optionId:'mild'},{groupId:'extras',optionId:'egg'},{groupId:'extras',optionId:'egg'}])).toBeNull();
  expect(resolveModifiers(groups,[{groupId:'spice',optionId:'mild'},{groupId:'other',optionId:'egg'}])).toBeNull();
  const selected=resolveModifiers(groups,[{groupId:'extras',optionId:'sauce'},{groupId:'spice',optionId:'mild'},{groupId:'extras',optionId:'egg'}]);
  expect(selected?.map(m=>m.optionId)).toEqual(['mild','egg','sauce']);
  expect(modifiedPrice(25000,selected ?? [])).toBe(31000);
  expect(modifiedPrice(Number.MAX_SAFE_INTEGER,selected ?? [])).toBeNull();
  expect(validModifierPrices(Number.MAX_SAFE_INTEGER,groups)).toBe(false);
  expect(validModifierPrices(25000,groups)).toBe(true);
  expect(modifierGroups.safeParse([{...groups[0],maxSelections:3}]).success).toBe(false);
  expect(modifierGroups.safeParse([{...groups[0],options:[{id:'x',name:'X',priceLak:-1}]}]).success).toBe(false);
  expect(modifierGroups.safeParse([groups[0],groups[0]]).success).toBe(false);
});
test('order modifier inputs accept identifiers only and preserve old normalized command',()=>{
  const plain={catalogVersion:1,items:[{productId:'rice',quantity:1}]};
  expect(submitOrderInput.parse(plain)).toEqual({catalogVersion:1,items:[{productId:'rice',quantity:1,note:''}]});
  expect(submitOrderInput.safeParse({...plain,items:[{productId:'rice',quantity:1,modifiers:[{groupId:'spice',optionId:'mild',priceLak:0}]}]}).success).toBe(false);
});
