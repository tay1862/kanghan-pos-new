import { stagingSmoke } from '../src/staging-smoke';

const [origin,approval,...other]=process.argv.slice(2);
if(!origin||approval!=='--approved-live-smoke'||other.length){
  console.error('Provide the exact approved staging origin and --approved-live-smoke before contacting the live test API.');
  process.exit(1);
}
const issues=await stagingSmoke(origin,process.env.KANGHAN_PILOT_APPROVED_ORIGIN,fetch);
if(issues.length){
  for(const issue of issues)console.error(issue);
  process.exitCode=1;
}else console.log('Approved staging API liveness and anonymous denial passed. No sign-in or write was attempted.');
