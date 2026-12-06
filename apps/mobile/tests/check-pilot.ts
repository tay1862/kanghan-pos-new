import app from '../app.json';
import eas from '../eas.json';
import { verifyPilot } from '../pilot-config';

const findings=verifyPilot(app,eas,{
  api:process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN,
  expected:process.env.KANGHAN_PILOT_APPROVED_ORIGIN,
  projectId:process.env.EXPO_PUBLIC_KANGHAN_EAS_PROJECT_ID,
  pushRequired:process.env.KANGHAN_PILOT_TEST_PUSH==='true',
});
if(findings.length){
  for(const finding of findings)console.error(finding);
  process.exitCode=1;
}else console.log('Pilot configuration checks passed. Nothing built, signed, deployed, or submitted.');
