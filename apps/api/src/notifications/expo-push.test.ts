import { expect, test } from 'bun:test';
import { getExpoReceipt, sendExpoPush } from './expo-push';

const id = crypto.randomUUID();
const token = `ExpoPushToken[${crypto.randomUUID()}]`;
const recipient = { token, noticeId: id, kind: 'production.ready' as const, locale: 'lo' as const };
const reply =
  (value: unknown, status = 200) =>
  async () =>
    Response.json(value, { status });
test('provider accepts a minimal notification request and returns a ticket, not physical acknowledgement', async () => {
  const providerId = crypto.randomUUID();
  const transport = async (url: string, request: RequestInit) => {
    expect(String(url)).toBe('https://exp.host/--/api/v2/push/send');
    expect(request.redirect).toBe('error');
    const headers = new Headers(request.headers);
    expect(headers.get('Authorization')).toBe('Bearer fixture');
    const [body] = JSON.parse(String(request.body));
    expect(body.data).toEqual({ noticeId: id });
    expect(body.to).toBe(token);
    expect(body.channelId).toBe('kitchen-ready');
    expect(body.collapseId).toBe(id);
    return Response.json({ data: [{ status: 'ok', id: providerId }] });
  };
  expect(await sendExpoPush(recipient, { transport, accessToken: 'fixture' })).toEqual({
    state: 'accepted',
    ticketId: providerId,
  });
  expect(
    await getExpoReceipt(providerId, { transport: reply({ data: { [providerId]: { status: 'ok' } } }) }),
  ).toEqual({ state: 'provider-accepted' });
  expect(await getExpoReceipt(providerId, { transport: reply({ data: {} }) })).toEqual({ state: 'pending' });
});
test('provider errors are classified without returning raw provider messages or secrets', async () => {
  expect(await sendExpoPush(recipient, { transport: reply({ raw: token }, 429) })).toEqual({ state: 'retry' });
  expect(await sendExpoPush(recipient, { transport: reply({}, 401) })).toEqual({ state: 'unconfigured' });
  expect(
    await sendExpoPush(recipient, {
      transport: reply({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' }, message: token }] }),
    }),
  ).toEqual({ state: 'invalid-token' });
  expect(
    await getExpoReceipt(id, {
      transport: reply({ data: { [id]: { status: 'error', details: { error: 'MismatchSenderId' } } } }),
    }),
  ).toEqual({ state: 'unconfigured' });
  expect(
    await getExpoReceipt(id, {
      transport: reply({ data: { [id]: { status: 'error', details: { error: 'DeviceNotRegistered' } } } }),
    }),
  ).toEqual({ state: 'invalid-token' });
  expect(
    await sendExpoPush(recipient, {
      transport: reply({ data: [{ status: 'error', details: { error: 'MessageTooBig' } }] }),
    }),
  ).toEqual({ state: 'invalid-payload' });
});
