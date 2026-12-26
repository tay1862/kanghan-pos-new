import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer, username } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema';
import type { RealtimeNamespace } from '../notifications/realtime';

export interface SqlStatement {
  bind(...values: SqlValue[]): SqlStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}
export type SqlValue = string | number | null;
export interface Db {
  prepare(sql: string): SqlStatement;
  batch(statements: SqlStatement[]): Promise<unknown>;
}
export type Bindings = {
  DB?: Db;
  REALTIME?: RealtimeNamespace;
  PUSH_TOKEN_KEY?: string;
  PUSH_SEND_ENABLED?: string;
  EXPO_PUSH_ACCESS_TOKEN?: string;
  FINANCIAL_WRITES_ENABLED?: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
};

export function authFor(env: Bindings) {
  if (!env?.DB || !env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32 || !env.BETTER_AUTH_URL) return null;
  const baseURL = new URL(env.BETTER_AUTH_URL);
  if (baseURL.protocol !== 'https:' && !(baseURL.protocol === 'http:' && baseURL.hostname === 'localhost')) return null;
  const database = drizzle(env.DB as Parameters<typeof drizzle>[0],{schema});
  return betterAuth({
    baseURL: baseURL.origin,
    basePath: '/api/v1/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(database,{provider:'sqlite',schema}),
    emailAndPassword: {enabled:true,disableSignUp:true,minPasswordLength:12,maxPasswordLength:128},
    plugins: [username(), bearer({requireSignature:true})],
    session: { cookieCache:{enabled:false} },
    advanced: {useSecureCookies:baseURL.protocol === 'https:'},
    logger: {disabled:true},
    rateLimit: { enabled:true,storage:'database',customRules:{'/sign-in/username':{window:60,max:10}} },
  });
}
