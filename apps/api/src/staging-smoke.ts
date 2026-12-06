import { healthResponse } from '@kanghan/contracts';
import { isStagingWorkerOrigin } from './staging-preflight';

type Check='ORIGIN_NOT_APPROVED'|'HEALTH_NOT_READY'|'AUTH_DEPENDENCY_UNAVAILABLE'|'ANONYMOUS_ACCESS_NOT_DENIED'|'NETWORK_OR_REDIRECT';
type Requester=(input:string,init:RequestInit)=>Promise<Response>;
const json=(response:Response)=>response.headers.get('Content-Type')?.split(';')[0]?.trim()==='application/json';

/** Read-only smoke tests for an explicitly approved disposable staging API; no auth, writes, or redirects. */
export async function stagingSmoke(origin:string|undefined,approvedOrigin:string|undefined,request:Requester):Promise<Check[]>{
  if(!origin||origin!==approvedOrigin||!isStagingWorkerOrigin(origin))return ['ORIGIN_NOT_APPROVED'];
  async function get(path:string){
    const result=await request(origin+path,{method:'GET',headers:{Accept:'application/json'},
      credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8_000)});
    if(result.redirected||result.status>=300&&result.status<400)throw new Error('redirect');
    return result;
  }
  try{
    const issues:Check[]=[];
    const health=await get('/health');
    if(health.status!==200||!json(health)||!healthResponse.safeParse(await health.json().catch(()=>null)).success)
      issues.push('HEALTH_NOT_READY');
    const me=await get('/api/v1/me');
    if(me.status===503)issues.push('AUTH_DEPENDENCY_UNAVAILABLE');
    else {
      const body=json(me)?(await me.json().catch(()=>null) as {error?:{code?:unknown}}|null):null;
      if(me.status!==401||body?.error?.code!=='UNAUTHENTICATED'||me.headers.get('Cache-Control')!=='no-store')
        issues.push('ANONYMOUS_ACCESS_NOT_DENIED');
    }
    return issues;
  }catch{
    return ['NETWORK_OR_REDIRECT'];
  }
}
