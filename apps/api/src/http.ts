import type { Context } from 'hono';
import { z } from 'zod';
import type { Bindings,Db } from './auth/config';
import type { Command } from './commands';
import { ApiError } from './commands';
export type Env={
  Bindings:Bindings;
  Variables:{requestId:string;db:Db;actor:string;session:string;location:string;timezone:string;roles:string[]};
};
export type C=Context<Env>;
export const cash=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const ver=z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const uuid=z.uuid();
export function json(c:C,data:unknown,status:200|201=200){return c.json({data,requestId:c.get('requestId')},status);}
export function err(c: C, e: ApiError) {
  return c.json({ error: { code: e.code, details: e.details }, requestId: c.get('requestId') }, e.status);
}
export async function input<T>(c:C,schema:z.ZodType<T>){
  const body=await c.req.json().catch(()=>undefined);
  const parsed=schema.safeParse(body);
  if (!parsed.success) throw new ApiError('INVALID_INPUT',400);
  return parsed.data;
}
export function command(c:C):Command{
  const key=uuid.safeParse(c.req.header('Idempotency-Key'));
  if(!key.success) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED',400);
  const now=Date.now();
  return {db:c.get('db'),roles:c.get('roles'),actor:c.get('actor'),session:c.get('session'),location:c.get('location'),key:key.data.toLowerCase(),
    requestId:c.get('requestId'),now,time:new Date(now).toISOString()};
}
export function requireRole(c:C,...roles:string[]){
  if(!c.get('roles').some(r=>roles.includes(r))) throw new ApiError('FORBIDDEN',403);
}
