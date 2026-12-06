import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { app } from '../src/app';
export { LocationRealtime } from '../src/realtime';
import { runPushBatch } from '../src/push-dispatch';
import type { Bindings } from '../src/auth/config';
import * as schema from '../src/auth/schema';

export default {
  async fetch(request:Request,env:Bindings,execution:Parameters<typeof app.fetch>[2]) {
    if (env.BETTER_AUTH_URL==='http://localhost' && new URL(request.url).origin==='http://localhost' && new URL(request.url).pathname==='/test-fixtures' && request.method==='POST') {
      if (!env.DB || !env.BETTER_AUTH_SECRET) return new Response(null,{status:503});
      const auth=betterAuth({
        baseURL:'http://localhost',secret:env.BETTER_AUTH_SECRET,
        database:drizzleAdapter(drizzle(env.DB as Parameters<typeof drizzle>[0],{schema}),{provider:'sqlite',schema}),
        plugins:[username()],emailAndPassword:{enabled:true},
      });
      const db=env.DB;
      await db.batch([
        db.prepare("INSERT INTO organizations(id,name) VALUES('qa','Synthetic')"),
        db.prepare("INSERT INTO business_locations(id,organization_id,name) VALUES('restaurant','qa','Synthetic Shop'),('other','qa','Synthetic Other')"),
      ]);
      const credentials=[];
      for (const [role,location] of [['OWNER','restaurant'],['STAFF','restaurant'],['PRODUCTION','restaurant'],['STAFF','other']]) {
        const tag='qa'+crypto.randomUUID().replaceAll('-','').slice(0,12);
        const password=crypto.randomUUID()+crypto.randomUUID();
        const {user}=await auth.api.signUpEmail({body:{email:`${tag}@example.test`,name:tag,username:tag,password}});
        await db.batch([
          db.prepare('INSERT INTO memberships(location_id,user_id) VALUES (?,?)').bind(location,user.id),
          db.prepare('INSERT INTO user_roles(location_id,user_id,role) VALUES (?,?,?)').bind(location,user.id,role),
        ]);
        credentials.push({username:tag,password,id:user.id});
      }
      return Response.json(credentials);
    }
    if(env.BETTER_AUTH_URL==='http://localhost'&&new URL(request.url).origin==='http://localhost'&&
      new URL(request.url).pathname==='/test-push-dispatch'&&request.method==='POST'){
      const test=await request.json() as {now?:number;mode?:string};
      const now=test.now;
      if(typeof now!=='number'||!Number.isSafeInteger(now)||!['disabled','retry','success','invalid'].includes(test.mode??''))
        return new Response(null,{status:400});
      const calls:string[]=[];
      await runPushBatch({...env,PUSH_SEND_ENABLED:test.mode==='disabled'?'false':'true',EXPO_PUSH_ACCESS_TOKEN:'fixture'},async(url,init)=>{
        if(url.endsWith('/send')){
          calls.push('send');
          const [body]=JSON.parse(String(init.body)) as {to:string;data:Record<string,unknown>}[];
          if(!body.to.startsWith('ExpoPushToken[')||Object.keys(body.data).join(',')!=='noticeId')throw new Error('test payload');
          return test.mode==='retry'?Response.json({}, {status:429}):Response.json({data:[{status:'ok',id:crypto.randomUUID()}]});
        }
        if(!url.endsWith('/getReceipts'))throw new Error('test route');
        calls.push('receipt');
        const {ids}=JSON.parse(String(init.body)) as {ids:string[]};
        return Response.json({data:Object.fromEntries(ids.map(id=>[id,test.mode==='invalid'?
          {status:'error',details:{error:'DeviceNotRegistered'}}:{status:'ok'}]))});
      },()=>now);
      return Response.json({calls});
    }
    return app.fetch(request,env,execution);
  },
};
