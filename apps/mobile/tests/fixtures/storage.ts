import { type Row, type Storage, maxAge } from '../../src/offline/storage';

const limit = 80;
// In-memory storage for tests.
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
