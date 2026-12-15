type Locale = 'lo' | 'th' | 'en';
type EventKind = 'production.ready' | 'order.submitted' | 'ticket.bill_requested' | 'production.rerouted';
type Target = { token: string; noticeId: string; locale: Locale; kind: EventKind };
type Failed = { state: 'retry' | 'invalid-token' | 'invalid-payload' | 'unconfigured' };
export type SendResult = Failed | { state: 'accepted'; ticketId: string };
export type ReceiptResult = Failed | { state: 'pending' | 'provider-accepted' };
type ProviderEntry = { status?: unknown; id?: unknown; details?: { error?: unknown } };
type ProviderReply = { data?: unknown; errors?: unknown };

const endpoint = 'https://exp.host/--/api/v2/push';
const validReceipt = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tokenFormat = /^(?:ExpoPushToken|ExponentPushToken)\[[a-zA-Z0-9_-]{16,200}\]$/;
const safeMessage = {
  lo: 'ມີແຈ້ງເຕືອນໃໝ່. ເປີດແອັບເພື່ອເບິ່ງ.',
  th: 'มีการแจ้งเตือนใหม่ เปิดแอปเพื่อดู',
  en: 'New update. Open the app to view it.',
};
const channels: Record<EventKind, string> = {
  'production.ready': 'kitchen-ready',
  'order.submitted': 'kitchen-orders',
  'ticket.bill_requested': 'bill-requests',
  'production.rerouted': 'kitchen-routing',
};
function providerError(code: unknown): Failed {
  if (code === 'DeviceNotRegistered') return { state: 'invalid-token' };
  if (code === 'MessageTooBig' || code === 'PUSH_TOO_MANY_NOTIFICATIONS' || code === 'PUSH_RECEIPTS_TOO_MANY_IDS')
    return { state: 'invalid-payload' };
  if (
    code === 'InvalidCredentials' ||
    code === 'MismatchSenderId' ||
    code === 'PUSH_TOO_MANY_EXPERIENCE_IDS' ||
    code === 'UNAUTHORIZED'
  )
    return { state: 'unconfigured' };
  return { state: 'retry' };
}
const transportError = (status: number): Failed => ({
  state:
    status === 429 || status >= 500
      ? 'retry'
      : status === 401 || status === 403 || status === 404
        ? 'unconfigured'
        : 'invalid-payload',
});
type Transport = (url: string, request: RequestInit) => Promise<Response>;
type Configuration = { accessToken?: string; transport: Transport };
async function exchange(
  path: 'send' | 'getReceipts',
  body: unknown,
  options: Configuration,
): Promise<{ failure: Failed } | { reply: ProviderReply | null }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    const res = await options.transport(`${endpoint}/${path}`, {
      method: 'POST',
      signal: abort.signal,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { failure: transportError(res.status) } as const;
    return { reply: (await res.json()) as ProviderReply | null } as const;
  } catch {
    return { failure: { state: 'retry' } as Failed } as const;
  } finally {
    clearTimeout(timer);
  }
}
function firstError(reply: ProviderReply | null): Failed {
  const errors = reply?.errors;
  const first = Array.isArray(errors) ? (errors[0] as { code?: unknown } | undefined) : undefined;
  return providerError(first?.code);
}
export async function sendExpoPush(to: Target, options: Configuration): Promise<SendResult> {
  if (!tokenFormat.test(to.token) || !validReceipt.test(to.noticeId)) return { state: 'invalid-payload' };
  const channel = channels[to.kind];
  if (!channel || !safeMessage[to.locale]) return { state: 'invalid-payload' };
  const result = await exchange(
    'send',
    [
      {
        to: to.token,
        title: 'Kanghan POS',
        body: safeMessage[to.locale],
        sound: 'default',
        data: { noticeId: to.noticeId },
        channelId: channel,
        threadId: channel,
        tag: to.noticeId,
        collapseId: to.noticeId,
        ttl: 600,
        priority: 'default',
      },
    ],
    options,
  );
  if ('failure' in result) return result.failure;
  const data = result.reply?.data;
  if (!Array.isArray(data) || data.length !== 1) return firstError(result.reply);
  const ticket = data[0] as ProviderEntry | null;
  if (ticket?.status === 'ok' && typeof ticket.id === 'string' && validReceipt.test(ticket.id))
    return { state: 'accepted', ticketId: ticket.id };
  return providerError(ticket?.details?.error);
}
export async function getExpoReceipt(ticketId: string, options: Configuration): Promise<ReceiptResult> {
  if (!validReceipt.test(ticketId)) return { state: 'invalid-payload' };
  const result = await exchange('getReceipts', { ids: [ticketId] }, options);
  if ('failure' in result) return result.failure;
  const data = result.reply?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return firstError(result.reply);
  const entry = (data as Record<string, ProviderEntry | undefined>)[ticketId];
  if (entry === undefined) return { state: 'pending' };
  return entry?.status === 'ok' ? { state: 'provider-accepted' } : providerError(entry?.details?.error);
}
