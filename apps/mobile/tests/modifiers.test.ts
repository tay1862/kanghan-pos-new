import { expect, test } from 'bun:test';
import type { MenuProduct, ModifierSelection } from '@kanghan/contracts';
import { add, amount, canSendLine, edit, editModifiers, empty, makeBody, reprice, splitOne } from '../src/orders/basket';

const p: MenuProduct={id:'rice',name:'Rice',names:{lo:'ເຂົ້າ'},categoryId:'dishes',categoryName:'Dishes',priceLak:25000,available:1,orderable:true,destinationStationId:'kitchen',destinationStationName:'Kitchen',
  modifierGroups:[{id:'extra',name:'Extra',minSelections:0,maxSelections:1,options:[{id:'egg',name:'ໄຂ່',priceLak:5000},{id:'sauce',name:'ແຈ່ວ',priceLak:1000}]}]};
const egg:ModifierSelection=[{groupId:'extra',optionId:'egg'}];
const sauce:ModifierSelection=[{groupId:'extra',optionId:'sauce'}];
test('same choices merge, distinct choices and notes remain independent after portion split',()=>{
  let cart=add(empty(),1,p,false,egg);
  cart=add(cart,1,p,false,egg);
  cart=add(cart,1,p,false,sauce);
  expect(cart.lines.map(l=>l.quantity)).toEqual([2,1]);
  expect(amount(cart)).toBe(86000);
  cart=splitOne(cart,cart.lines[0].id).cart;
  cart=edit(cart,0,1,'no spices');
  cart=editModifiers(cart,0,sauce);
  expect(amount(cart)).toBe(82000);
  expect(makeBody(cart,1).items.map(i=>[i.quantity,i.note,i.modifiers])).toEqual([[1,'no spices',sauce],[1,'',egg],[1,'',sauce]]);
});
test('price changes keep original selection and remove withdrawn options only with explicit review',()=>{
  let cart=add(empty(),1,p,false,egg);
  const group=p.modifierGroups?.[0];
  if (!group) throw new Error('Missing QA modifier group');
  const options=group.options;
  const latest={...p,modifierGroups:[{...group,options:[{...options[0],priceLak:6000},options[1]]}]};
  cart=reprice(cart,{catalogVersion:2,categories:[],products:[latest],nextCursor:null});
  expect(amount(cart)).toBe(31000);
  expect(cart.lines[0].previousPrice).toBe(30000);
  cart=reprice(cart,{catalogVersion:3,categories:[],products:[{...latest,modifierGroups:[]}],nextCursor:null});
  expect(canSendLine(cart.lines[0])).toBe(false);
  expect(()=>makeBody(cart,1)).toThrow();
  cart=editModifiers(cart,0,[]);
  expect(amount(cart)).toBe(25000);
  expect(makeBody(cart,1).items[0].modifiers).toBeUndefined();
});

test('a frozen queued body retains selected IDs and per-portion prices after serialization',()=>{
  const cart=add(empty(),1,p,false,egg);
  const frozen=JSON.stringify(makeBody(cart,2,true));
  const loaded=JSON.parse(JSON.stringify(cart)) as typeof cart;
  expect(amount(loaded)).toBe(30000);
  expect(loaded.lines[0].modifierSnapshot?.[0]).toMatchObject({optionId:'egg',optionName:'ໄຂ່',priceLak:5000});
  expect(JSON.stringify(makeBody(loaded,2,true))).toBe(frozen);
});
