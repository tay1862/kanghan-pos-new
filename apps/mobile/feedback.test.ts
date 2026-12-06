import { expect,test } from 'bun:test';
import { emptyFeedback,waitingLabel } from './feedback';

test('shows context-specific translated empties only after successful empty loads',()=>{
  const state={count:0,pending:false,failed:false};
  expect(emptyFeedback('lo','production',state)).toContain('ຈຸດນີ້');
  expect(emptyFeedback('th','tickets',state)).toContain('บิล');
  expect(emptyFeedback('en','tickets',{...state,filtered:true})).toContain('search or filter');
  expect(emptyFeedback('en','inbox',{...state,pending:true})).toBeUndefined();
  expect(emptyFeedback('en','catalog',{...state,failed:true})).toBeUndefined();
  expect(emptyFeedback('en','merge',{...state,count:2})).toBeUndefined();
  for(const lang of ['lo','th','en'] as const)expect(waitingLabel(lang)).toEndWith('…');
});
