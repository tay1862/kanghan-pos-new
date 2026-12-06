import { expect,test } from 'bun:test';
import app from './app.json';
import eas from './eas.json';
import { verifyPilot } from './pilot-config';

const staging='https://kanghan-staging.example.test';
test('pilot profiles and pairing checks are offline and never point a preview at production',()=>{
  expect(verifyPilot(app,eas,{api:staging,expected:staging})).toEqual([]);
  expect(verifyPilot(app,eas,{})).toContain('The bare HTTPS API origin must match the separately approved pilot origin.');
  expect(verifyPilot(app,eas,{api:staging,expected:'https://other-staging.example.test'})).not.toHaveLength(0);
  expect(verifyPilot(app,eas,{api:'https://kanghan.example.test',expected:'https://kanghan.example.test'})).toContain('The pilot build requires an explicitly named staging host.');
  expect(verifyPilot(app,eas,{api:staging,expected:staging,pushRequired:true})).toContain('Push UAT requires the approved staging EAS project ID.');
  expect(verifyPilot(app,{...eas,submit:{}},{api:staging,expected:staging})).not.toHaveLength(0);
});
