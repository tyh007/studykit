import { afterEach, beforeEach } from 'vitest';
import { describeBoardRepositoryContract } from '../../repositories/__test-helpers__/boardRepositoryContract';
import { db } from '../../lib/db';
import { createDexieBoardRecordStore } from './dexieBoardRecordStore';
import type { BoardRecordStore } from '../../repositories/board';

beforeEach(async () => {
  await db.boardRecords.clear();
});
afterEach(async () => {
  await db.boardRecords.clear();
});

describeBoardRepositoryContract('web IndexedDB', () => {
  const real = createDexieBoardRecordStore(db);
  let fail = false;
  const store: BoardRecordStore = {
    readContainer: (key) => real.readContainer(key),
    write: async (key, ops) => {
      if (fail) {
        fail = false;
        throw new Error('QuotaExceededError');
      }
      return real.write(key, ops);
    },
  };
  return {
    store,
    failNextWrite: () => { fail = true; },
    seedRaw: async (containerKey, type, id, value) => {
      await db.boardRecords.put({ key: `${type}:${id}`, containerKey, type, id, value });
    },
  };
});
