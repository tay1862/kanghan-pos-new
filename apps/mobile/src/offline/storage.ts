// Keep short-lived read snapshots separate from drafts that must survive a relaunch.
export type Row = { name: string; value: string; saved: number; lock: string };
type SqlValue = string | number;
interface Database {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...args: SqlValue[]): Promise<{ changes: number }>;
  getAllAsync<T>(sql: string, ...args: SqlValue[]): Promise<T[]>;
}
export interface Storage {
  get(scope: string, kind: 'page' | 'draft', name?: string): Promise<Row[]>;
  write(scope: string, kind: 'page' | 'draft', row: Row, unlock: string): Promise<void>;
  remove(scope: string, name: string, unlock: string): Promise<void>;
  clear(scope: string): Promise<void>;
}
export const maxAge = 24 * 60 * 60 * 1000;
export const pageLimit = 80;
export function sqliteStorage(open: () => Promise<Database>, clock: () => number = Date.now): Storage {
  let instance: Promise<Database> | undefined;
  const purgeExpiredPages = (sql: Database) =>
    sql.runAsync("DELETE FROM order_local_v1 WHERE kind='page' AND saved<=?", clock() - maxAge);

  function db() {
    instance ??= open()
      .then(async (sql) => {
        await sql.execAsync(`CREATE TABLE IF NOT EXISTS order_local_v1(
        scope TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('page','draft')),name TEXT NOT NULL,
        value TEXT NOT NULL,saved INTEGER NOT NULL,lock TEXT NOT NULL,
        PRIMARY KEY(scope,kind,name)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS order_local_page_expiry ON order_local_v1(saved) WHERE kind='page'`);
        await purgeExpiredPages(sql);
        return sql;
      })
      .catch((error) => {
        instance = undefined;
        throw error;
      });
    return instance;
  }
  return {
    async get(scope, kind, name) {
      const sql = await db();
      if (kind === 'page') await purgeExpiredPages(sql);
      return sql.getAllAsync<Row>(
        `SELECT name,value,saved,lock FROM order_local_v1 WHERE scope=? AND kind=?${name === undefined ? '' : ' AND name=?'} ORDER BY saved DESC,name`,
        scope,
        kind,
        ...(name === undefined ? [] : [name]),
      );
    },
    async write(scope, kind, { name, value, saved, lock }, unlock) {
      const sql = await db();
      // Ordinary autosaves can never overwrite an order whose receipt is outstanding.
      const result = unlock
        ? await sql.runAsync(
            'UPDATE order_local_v1 SET value=?,saved=?,lock=? WHERE scope=? AND kind=? AND name=? AND lock=?',
            value,
            saved,
            lock,
            scope,
            kind,
            name,
            unlock,
          )
        : await sql.runAsync(
            `INSERT INTO order_local_v1(scope,kind,name,value,saved,lock)
        VALUES(?,?,?,?,?,?) ON CONFLICT(scope,kind,name) DO UPDATE SET
        value=excluded.value,saved=excluded.saved,lock=excluded.lock WHERE order_local_v1.lock=?`,
            scope,
            kind,
            name,
            value,
            saved,
            lock,
            unlock,
          );
      if (result.changes !== 1) throw Error('Outstanding order');
      if (kind === 'page') {
        await purgeExpiredPages(sql);
        await sql.runAsync(
          `DELETE FROM order_local_v1 WHERE scope=? AND kind='page' AND
        name IN (SELECT name FROM order_local_v1 WHERE scope=? AND kind='page' ORDER BY saved DESC,name LIMIT -1 OFFSET ?)`,
          scope,
          scope,
          pageLimit,
        );
      }
    },
    async remove(scope, name, unlock) {
      const sql = await db();
      const result = await sql.runAsync(
        "DELETE FROM order_local_v1 WHERE scope=? AND kind='draft' AND name=? AND lock=?",
        scope,
        name,
        unlock,
      );
      if (!result.changes && (await this.get(scope, 'draft', name)).length) throw Error('Outstanding order');
    },
    async clear(scope) {
      await (await db()).runAsync("DELETE FROM order_local_v1 WHERE scope=? AND kind='page'", scope);
    },
  };
}
