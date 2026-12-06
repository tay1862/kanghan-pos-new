import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { Hono } from 'hono';

type Bindings = { DB: Parameters<typeof drizzle>[0] };
export const app = new Hono<{ Bindings: Bindings }>();
app.get('/health', (c) => c.json({ status: 'ok', scope: 'T01-local' }));
app.get('/compat', async (c) => {
  const database = drizzle(c.env.DB);
  try {
    const row = await database.get<{ checkValue: number }>(sql`select 1 as checkValue`);
    const auth = betterAuth({
      baseURL: 'http://localhost:8789',
      secret: crypto.randomUUID() + crypto.randomUUID(),
      database: drizzleAdapter(database, { provider: 'sqlite' }),
      emailAndPassword: { enabled: true, disableSignUp: true },
      plugins: [username()],
    });
    return c.json({ database: row?.checkValue === 1, usernamePlugin: typeof auth.api.signInUsername === 'function' });
  } catch {
    return c.json({ status: 'not_ready' }, 503);
  }
});
export default app;
