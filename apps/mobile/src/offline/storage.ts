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
const limit = 80;
export function sqliteStorage(open: () => Promise<Database>): Storage {
  let instance: Promise<Database> | undefined;
  function db() {
    instance ??= open()
      .then(async (sql) => {
        await sql.execAsync(`CREATE TABLE IF NOT EXISTS order_local_v1(
        scope TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('page','draft')),name TEXT NOT NULL,
        value TEXT NOT NULL,saved INTEGER NOT NULL,lock TEXT NOT NULL,
        PRIMARY KEY(scope,kind,name)
      ) WITHOUT ROWID`);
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
      if (kind === 'page')
        await sql.runAsync(
          `DELETE FROM order_local_v1 WHERE scope=? AND kind='page' AND
        (saved<? OR name IN (SELECT name FROM order_local_v1 WHERE scope=? AND kind='page' ORDER BY saved DESC,name LIMIT -1 OFFSET ?))`,
          scope,
          saved - maxAge,
          scope,
          limit,
        );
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

// The standalone preview never writes restaurant data to browser storage.
export function memoryStorage(): Storage {
  const data = new Map<string, Map<string, Row>>();
  const rows = (scope: string, kind: string) => {
    const key = JSON.stringify([scope, kind]);
    let bucket = data.get(key);
    if (!bucket) {
      bucket = new Map();
      data.set(key, bucket);
    }
    return bucket;
  };
  return {
    async get(scope, kind, name) {
      return Array.from(rows(scope, kind).values())
        .filter((r) => name === undefined || r.name === name)
        .sort((a, b) => b.saved - a.saved);
    },
    async write(scope, kind, row, unlock) {
      const bucket = rows(scope, kind);
      const old = bucket.get(row.name);
      if ((old?.lock ?? '') !== unlock) throw Error('Outstanding order');
      bucket.delete(row.name);
      bucket.set(row.name, row);
      if (kind === 'page')
        for (const [name, entry] of bucket)
          if (bucket.size > limit || entry.saved < row.saved - maxAge) bucket.delete(name);
    },
    async remove(scope, name, unlock) {
      const bucket = rows(scope, 'draft');
      const old = bucket.get(name);
      if (old && old.lock !== unlock) throw Error('Outstanding order');
      bucket.delete(name);
    },
    async clear(scope) {
      rows(scope, 'page').clear();
    },
  };
}
