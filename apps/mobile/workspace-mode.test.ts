import { expect,test } from 'bun:test';
import type { Identity } from './api';
import { modeFor,modePanes,modesFor,openingPane } from './workspace-mode';
const me:Identity={userId:'qa',roles:[
  {locationId:'restaurant',locationName:'Restaurant',role:'PRODUCTION'},
  {locationId:'restaurant',locationName:'Restaurant',role:'STAFF'},
  {locationId:'resort',locationName:'Resort',role:'PRODUCTION'},
],stations:[]};
test('mode cannot be carried across a location where the account does not have that role',()=>{
  expect(modesFor(me,'restaurant')).toEqual(['STAFF','PRODUCTION']);
  expect(modeFor(me,'restaurant','OWNER')).toBe('STAFF');
  expect(modeFor(me,'resort','STAFF')).toBe('PRODUCTION');
  expect(modeFor(me,'unknown','OWNER')).toBeUndefined();
  expect(openingPane(modeFor(me,'resort','STAFF'))).toBe('production');
});
test('only owner mode has admin and only valid station modes expose the production queue',()=>{
  expect(modePanes('STAFF',true)).toEqual(['tickets','catalog']);
  expect(modePanes('PRODUCTION',true)).toEqual(['production']);
  expect(modePanes('PRODUCTION',false)).toEqual(['production']);
  expect(modePanes('OWNER',true)).toContain('ownerCatalog');
  expect(modePanes(undefined,true)).toEqual([]);
});
