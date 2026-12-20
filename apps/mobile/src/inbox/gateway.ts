import { type Assignment, inboxPage, noticeDetail, noticeRead, syncSnapshot } from '@kanghan/contracts';
import { type Client, type Feed, notificationSync } from '../../notification-sync';
import type { Checkpoints } from './cursor';

export type Page = ReturnType<typeof inboxPage.parse>;
export type Notice = Page['notifications'][number];
export type Context = ReturnType<typeof noticeDetail.parse>;
export type Acknowledgement = ReturnType<typeof noticeRead.parse>;
export type Hooks = Pick<Client, 'publish' | 'revoked' | 'failed' | 'storageFailed' | 'connected'>;
export type Stream = Pick<ReturnType<typeof notificationSync>, 'refresh' | 'dispose'>;
export type InboxApi = {
  page(unread: boolean, before?: number): Promise<Page>;
  detail(row: Notice): Promise<Context>;
  read(row: Notice): Promise<Acknowledgement>;
  watch(hooks: Hooks): Stream;
};
export type InboxFactory = (token: string, assignment: Assignment, userId: string) => InboxApi;

function validatePage(page: Page, unread: boolean, before?: number) {
  const seen = new Set<string>();
  let previous = before ?? Number.POSITIVE_INFINITY;
  for (const n of page.notifications) {
    if (n.sequence >= previous || seen.has(n.id) || (unread && n.readAt)) throw new Error('Invalid page');
    previous = n.sequence;
    seen.add(n.id);
  }
  if (page.nextCursor !== null && (page.nextCursor !== previous || !seen.size))
    throw new Error('Invalid page cursor');
  if (page.notifications.filter((n) => !n.readAt).length > page.unreadCount)
    throw new Error('Invalid unread count');
  return page;
}

type Request = (path: string, method: 'GET' | 'POST' | 'PATCH') => Promise<unknown>;
export function notificationApi(
  request: Request,
  origin: string,
  assignment: Assignment,
  userId: string,
  storage?: Checkpoints,
): InboxApi {
  const scope = { userId, locationId: assignment.locationId };
  let acknowledged = 0;
  const id = (row: Notice) => {
    if (!/^[a-f0-9-]{36}$/i.test(row.id)) throw new Error('Invalid notice id');
    return `/notifications/${row.id}`;
  };
  return {
    async page(unread, before) {
      const query = [unread ? 'unread=1' : '', before === undefined ? '' : `before=${before}`]
        .filter(Boolean)
        .join('&');
      return validatePage(
        inboxPage.parse(await request(`/notifications${query ? `?${query}` : ''}`, 'GET')),
        unread,
        before,
      );
    },
    async detail(row) {
      const detail = noticeDetail.parse(await request(id(row), 'GET'));
      if (
        detail.id !== row.id ||
        detail.type !== row.type ||
        detail.sequence !== row.sequence ||
        (assignment.role === 'PRODUCTION' && detail.tickets.some((t) => t.ticketId !== null))
      )
        throw new Error('Invalid notice context');
      return detail;
    },
    async read(row) {
      const result = noticeRead.parse(await request(`${id(row)}/read`, 'PATCH'));
      if (result.id !== row.id) throw new Error('Invalid acknowledgement');
      acknowledged++;
      return result;
    },
    watch(hooks) {
      let revision = acknowledged;
      const sync = notificationSync(scope, {
        ...hooks,
        ...storage?.scoped(origin, userId, assignment),
        request: (_, path, method) => {
          if (path === '/notifications') revision = acknowledged;
          return request(path, method);
        },
        open: (protocols) => new WebSocket(`${origin.replace(/^https:/, 'wss:')}/api/v1/realtime`, protocols),
        publish: async (feed: Feed) => {
          validatePage(feed.inbox, false);
          // Replay carries hints only. Refresh current dashboard totals after all pages, once.
          if (feed.events.length && !feed.snapshot)
            feed.snapshot = syncSnapshot.parse(await request('/sync/snapshot', 'GET'));
          // A slow list response must not undo a read that finished while it was in flight.
          if (revision !== acknowledged) feed.inbox = await this.page(false);
          await hooks.publish(feed);
        },
      });
      sync.foreground(true);
      return sync;
    },
  };
}
