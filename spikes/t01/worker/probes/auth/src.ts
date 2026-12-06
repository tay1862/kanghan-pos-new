import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';

type Bindings = { DB: Parameters<typeof drizzle>[0] };

// Ephemeral, synthetic probe only, never use this as a live Worker.
export default {
  async fetch(request: Request, env: Bindings) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/test') return new Response(null,{status:404});
    const config = {
      baseURL: 'http://localhost',
      secret: crypto.randomUUID()+crypto.randomUUID(),
      database: drizzleAdapter(drizzle(env.DB,{schema}), {provider:'sqlite',schema}),
      plugins:[username()],
      rateLimit:{enabled:false},
    };
    const provisioner = betterAuth({...config,emailAndPassword:{enabled:true}});
    const restricted = betterAuth({...config,emailAndPassword:{enabled:true,disableSignUp:true}});
    const tag = crypto.randomUUID().replaceAll('-', '').slice(0,12);
    const name = 'test'+tag;
    const password = crypto.randomUUID()+crypto.randomUUID();
    // Test-only internal seeding; production Owner provisioning is intentionally not implemented.
    await provisioner.api.signUpEmail({body:{email:`${name}@example.test`,name,username:name,password}});
    const send = (path:string, body:Record<string,unknown>, cookie?:string) => restricted.handler(new Request('http://localhost/api/auth/'+path,{
      method:'POST',headers:{'content-type':'application/json',origin:'http://localhost',...(cookie?{cookie}:{})},body:JSON.stringify(body)
    }));
    const closedSignup = await send('sign-up/email',{name:'synthetic',email:'disabled@example.test',password});
    const bad = await send('sign-in/username',{username:name,password:'definitely-not-the-generated-password'});
    const good = await send('sign-in/username',{username:name,password});
    const sessionCookie = good.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
    const headers = new Headers({cookie:sessionCookie});
    const signedIn = await restricted.api.getSession({headers});
    const logout = await send('sign-out',{},sessionCookie);
    const revoked = await restricted.api.getSession({headers});
    const result = {
      signupDenied:!closedSignup.ok, badPasswordDenied:!bad.ok,
      login:good.ok&&signedIn?.user.name===name,
      logout:logout.ok&&revoked===null,
    };
    return Response.json(result,{status:Object.values(result).every(Boolean)?200:500});
  },
};
