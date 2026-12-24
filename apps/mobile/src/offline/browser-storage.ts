import { maxAge, pageLimit, type Row, type Storage } from './storage';

type Kind = 'draft' | 'page';
type SavedRow = Row & { scope: string; kind: Kind };

export function browserStorage(factory: IDBFactory, clock = Date.now): Storage {
  let opened: Promise<IDBDatabase> | undefined;
  const open = () => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('kanghan-orders', 1);
      request.onupgradeneeded = () => {
        const rows = request.result.createObjectStore('orders', { keyPath: ['scope', 'kind', 'name'] });
        rows.createIndex('scope', ['scope', 'kind']);
        rows.createIndex('saved', ['kind', 'saved']);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opened = undefined;
        };
        resolve(db);
      };
    }).catch((error: unknown) => {
      opened = undefined;
      throw error;
    });
    return opened;
  };

  async function transaction<T>(
    mode: IDBTransactionMode,
    work: (rows: IDBObjectStore, result: (value: T) => void, abort: () => void) => void,
  ) {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('orders', mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? new Error('Outstanding order'));
      work(
        tx.objectStore('orders'),
        (result) => {
          value = result;
        },
        () => tx.abort(),
      );
    });
  }

  function purge(rows: IDBObjectStore, cutoff: number) {
    const request = rows
      .index('saved')
      .getAllKeys(IDBKeyRange.bound(['page', 0], ['page', Math.max(0, cutoff)]));
    request.onsuccess = () => {
      for (const key of request.result) rows.delete(key);
    };
  }

  return {
    get(scope, kind, name) {
      return transaction<Row[]>(kind === 'page' ? 'readwrite' : 'readonly', (rows, finish) => {
        const cutoff = clock() - maxAge;
        if (kind === 'page') purge(rows, cutoff);
        const read = rows.index('scope').getAll([scope, kind]);
        read.onsuccess = () =>
          finish(
            (read.result as SavedRow[])
              .filter(
                (row) =>
                  (name === undefined || row.name === name) && (kind === 'draft' || row.saved > cutoff),
              )
              .sort((a, b) => b.saved - a.saved || a.name.localeCompare(b.name))
              .map(({ name, value, saved, lock }) => ({ name, value, saved, lock })),
          );
      });
    },
    write(scope, kind, row, unlock) {
      return transaction<void>('readwrite', (rows, finish, abort) => {
        const get = rows.get([scope, kind, row.name]);
        get.onsuccess = () => {
          const saved = get.result as SavedRow | undefined;
          if ((saved?.lock ?? '') !== unlock) return abort();
          rows.put({ ...row, scope, kind });
          if (kind === 'page') {
            const cutoff = clock() - maxAge;
            purge(rows, cutoff);
            const read = rows.index('scope').getAll([scope, kind]);
            read.onsuccess = () => {
              for (const entry of (read.result as SavedRow[])
                .filter((entry) => entry.saved > cutoff)
                .sort((a, b) => b.saved - a.saved || a.name.localeCompare(b.name))
                .slice(pageLimit))
                rows.delete([scope, kind, entry.name]);
            };
          }
          finish(undefined);
        };
      });
    },
    remove(scope, name, unlock) {
      return transaction<void>('readwrite', (rows, finish, abort) => {
        const key = [scope, 'draft', name];
        const get = rows.get(key);
        get.onsuccess = () => {
          const saved = get.result as SavedRow | undefined;
          if (saved && saved.lock !== unlock) return abort();
          rows.delete(key);
          finish(undefined);
        };
      });
    },
    clear(scope) {
      return transaction<void>('readwrite', (rows, finish) => {
        const read = rows.index('scope').getAllKeys([scope, 'page']);
        read.onsuccess = () => {
          for (const key of read.result) rows.delete(key);
          finish(undefined);
        };
      });
    },
  };
}
