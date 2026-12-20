import type { Assignment } from '@kanghan/contracts';

export interface Checkpoints {
  scoped(
    origin: string,
    user: string,
    assignment: Assignment,
  ): {
    restore(): Promise<number | undefined>;
    save(cursor: number): Promise<void>;
  };
}

interface Database {
  execAsync(query: string): Promise<void>;
  getFirstAsync<T>(query: string, ...values: string[]): Promise<T | null>;
  runAsync(query: string, ...values: (string | number)[]): Promise<unknown>;
}

// A cursor is only a replay optimization. Never cache a session, event body or ticket here.
export function checkpoints(open: () => Promise<Database>): Checkpoints {
  let opening: Promise<Database> | undefined;
  function database() {
    opening ??= open()
      .then(async (db) => {
        await db.execAsync(`CREATE TABLE IF NOT EXISTS notification_cursors (
        origin TEXT NOT NULL, account TEXT NOT NULL, location TEXT NOT NULL, role TEXT NOT NULL,
        sequence INTEGER NOT NULL CHECK(sequence >= 0),
        PRIMARY KEY(origin,account,location,role)
      ) WITHOUT ROWID`);
        return db;
      })
      .catch((error) => {
        opening = undefined;
        throw error;
      });
    return opening;
  }
  return {
    scoped(origin, user, { locationId, role }) {
      const key = [origin, user, locationId, role];
      return {
        async restore() {
          const row = await (await database()).getFirstAsync<{ sequence: number }>(
            'SELECT sequence FROM notification_cursors WHERE origin=? AND account=? AND location=? AND role=?',
            ...key,
          );
          return row?.sequence;
        },
        async save(cursor) {
          if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Invalid checkpoint');
          await (await database()).runAsync(
            `INSERT INTO notification_cursors (origin,account,location,role,sequence) VALUES (?,?,?,?,?)
             ON CONFLICT(origin,account,location,role) DO UPDATE SET sequence=excluded.sequence`,
            ...key,
            cursor,
          );
        },
      };
    },
  };
}
