import { expect,test } from 'bun:test';
import type { Unit } from './api';
import { groupKds,unitElapsed } from './kds-view';

const time='2026-12-06T12:00:00.000Z';
const rice:Unit={id:'a',ticketId:'ticket',ticketNo:42,batchId:'round-one',itemId:'rice-1',ordinal:1,submittedAt:time,startedAt:null,finishedAt:null,
  position:'ໂຕະ 18',name:'ເຂົ້າຜັດ',status:'PENDING',version:1,note:'ບໍ່ເຜັດ'};
test('kitchen groups ticket/round/item without merging equal names with separate notes or portions',()=>{
  const two={...rice,id:'b',ordinal:2};
  const hot={...rice,id:'c',itemId:'rice-2',note:'ເຜັດ'};
  const round={...rice,id:'d',itemId:'rice-3',batchId:'round-two'};
  const batches=groupKds([two,rice,hot,round]);
  expect(batches).toHaveLength(2);
  expect(batches[0].position).toBe('ໂຕະ 18');
  expect(batches[0].items.map(x=>x.note)).toEqual(['ບໍ່ເຜັດ','ເຜັດ']);
  expect(batches[0].items[0].units.map(x=>x.id)).toEqual(['a','b']);
  expect(batches[1].items[0].units.map(x=>x.id)).toEqual(['d']);
});
test('waiting is timed from send; preparation from the recorded Start; history has no running timer',()=>{
  const now=Date.parse(time)+90000;
  expect(unitElapsed(rice,now)).toBe('1:30');
  expect(unitElapsed({...rice,status:'PREPARING',startedAt:new Date(now-22000).toISOString()},now)).toBe('0:22');
  expect(unitElapsed({...rice,status:'CANCELLED'},now)).toBeUndefined();
  expect(unitElapsed({...rice,submittedAt:'bad-date'},now)).toBeUndefined();
  expect(unitElapsed(rice,Date.parse(time)-1000)).toBe('0:00');
});
