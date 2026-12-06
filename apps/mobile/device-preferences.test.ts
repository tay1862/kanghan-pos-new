import { expect,test } from 'bun:test';
import { readDevicePreferences } from './device-preferences';
test('device preferences restore only supported themes and languages',()=>{
  expect(readDevicePreferences(null)).toEqual({locale:'lo',theme:'system'});
  expect(readDevicePreferences('{"locale":"th","theme":"dark","role":"OWNER"}')).toEqual({locale:'th',theme:'dark'});
  expect(readDevicePreferences('{"locale":"unsupported","theme":true}')).toEqual({locale:'lo',theme:'system'});
  expect(readDevicePreferences('{')).toEqual({locale:'lo',theme:'system'});
});
