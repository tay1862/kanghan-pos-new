import { expect,test } from 'bun:test';
import { Failure } from './api';
import type { Client } from './api';
import { pushNoticeId,resolvePushNotice,validProjectId } from './push-notice';
const id=crypto.randomUUID();
test('push tap carries an opaque notice id only and checks current authorized branches',async()=>{
  const scopes:unknown[]=[];
  const data={noticeId:id,locationId:'outside',ticketId:'untrusted'};
  const api:Pick<Client,'read'>={read:async<T>(...[_path,_method,args]:Parameters<Client['read']>)=>{
    scopes.push(args);
    if(args?.loc==='first')throw new Failure('NOT_FOUND');
    return {id} as T;
  }};
  expect(pushNoticeId({noticeId:'https://example.test/'})).toBeUndefined();
  expect(validProjectId('not-a-project')).toBeUndefined();
  expect(validProjectId(id)).toBe(id);
  expect(await resolvePushNotice(api,data,'first',['first','second'],'qa',()=>true)).toEqual({id,loc:'second'});
  expect(scopes).toEqual([{loc:'first',userId:'qa'},{loc:'second',userId:'qa'}]);
});
test('navigation is suppressed after logout or a mismatched result',async()=>{
  let current=true;
  const stale:Pick<Client,'read'>={read:async<T>()=>{current=false;return {id} as T;}};
  expect(await resolvePushNotice(stale,{noticeId:id},'first',['first'],'qa',()=>current)).toBeUndefined();
  const mismatch:Pick<Client,'read'>={read:async<T>()=>({id:'not-matching'}) as T};
  expect(await resolvePushNotice(mismatch,{noticeId:id},'first',['first'],'qa',()=>true)).toBeUndefined();
});
