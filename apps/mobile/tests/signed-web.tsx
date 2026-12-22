import { createRoot } from 'react-dom/client';
import { adminReceipts } from '../src/admin/gateway';
import { createApi } from '../src/api';
import { App, Configuration } from '../src/app';
import { FontStatus } from '../src/native-typography';
import { archive } from '../src/offline/archive';
import { sqliteStorage } from '../src/offline/storage';
import { Session } from '../src/session';

declare global {
  interface Window {
    callApi(
      url: string,
      method: string,
      headers: Record<string, string>,
      body: string | null,
    ): Promise<{
      body: string;
      status: number;
      token?: string;
    }>;
    localSql<T>(op: 'run' | 'get' | 'exec', query: string, params: (string | number)[]): Promise<T>;
    makeId(): string;
    testConfiguration?: boolean;
  }
}
const bridge = window;
const root = document.getElementById('root');
if (!root) throw new Error('UI test root missing');

const storage = sqliteStorage(async () => ({
  execAsync: (query) => bridge.localSql('exec', query, []),
  getAllAsync: (query, ...params) => bridge.localSql('get', query, params),
  runAsync: (query, ...params) => bridge.localSql('run', query, params),
}));
const api = createApi(
  'https://test.invalid',
  async (url, init) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const result = await bridge.callApi(
      url,
      init.method ?? 'GET',
      headers,
      typeof init.body === 'string' ? init.body : null,
    );
    return new Response(result.body, {
      status: result.status,
      headers: result.token ? { 'set-auth-token': result.token } : {},
    });
  },
  12000,
  undefined,
  archive(storage),
  adminReceipts(storage),
);
let token: string | null = null;
const session = new Session(
  api,
  {
    async read() {
      return token;
    },
    async save(value) {
      token = value;
    },
    async clear() {
      token = null;
    },
  },
  () => bridge.makeId(),
);
const configured = !bridge.testConfiguration;
if (configured) void session.start();

createRoot(root).render(
  <FontStatus.Provider value={true}>
    {configured ? (
      <App
        session={session}
        onLocaleChange={(locale) => {
          document.documentElement.lang = locale;
        }}
      />
    ) : (
      <Configuration />
    )}
  </FontStatus.Provider>,
);
