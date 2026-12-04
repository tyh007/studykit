/**
 * Web storage for the board (IndexedDB via Dexie, table `boardRecords`).
 * Only storage lives here; every board rule is in the shared
 * `repositories/boardRepository.ts`.
 */

import { db as defaultDb, type StudyKitDB } from '../../lib/db';
import type { BoardRecordStore, StoredBoardRecord } from '../../repositories/board';
import { createBoardRepository, type BoardRepositoryOptions } from '../../repositories/boardRepository';
import type { BoardRepository } from '../../repositories/board';

const rowKey = (type: string, id: string): string => `${type}:${id}`;

export function createDexieBoardRecordStore(database: StudyKitDB = defaultDb): BoardRecordStore {
  return {
    async readContainer(containerKey) {
      const rows = await database.boardRecords.where('containerKey').equals(containerKey).toArray();
      return rows.map((row): StoredBoardRecord => ({ type: row.type as StoredBoardRecord['type'], id: row.id, value: row.value }));
    },
    async write(containerKey, ops) {
      // One IndexedDB transaction: all of it lands or none of it does.
      await database.transaction('rw', database.boardRecords, async () => {
        const puts = ops.filter((op) => op.op === 'put');
        const deletes = ops.filter((op) => op.op === 'delete');
        if (puts.length > 0) {
          await database.boardRecords.bulkPut(
            puts.map((op) => ({ key: rowKey(op.type, op.id), containerKey, type: op.type, id: op.id, value: op.value })),
          );
        }
        if (deletes.length > 0) {
          await database.boardRecords.bulkDelete(deletes.map((op) => rowKey(op.type, op.id)));
        }
      });
    },
  };
}

export function createDexieBoardRepository(options?: BoardRepositoryOptions): BoardRepository {
  return createBoardRepository(createDexieBoardRecordStore(), options);
}
