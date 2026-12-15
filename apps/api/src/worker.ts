import app from './app';
import type { Bindings } from './auth/config';
import { runPushBatch } from './notifications/push-dispatch';

export { LocationRealtime } from './notifications/realtime';

export default {
  fetch: app.fetch,
  scheduled(_event: unknown, env: Bindings, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    ctx.waitUntil(runPushBatch(env, fetch));
  },
};
