/**
 * Desktop storage for the board: the workspace's SQLite `domain_records`
 * table, namespace `board` (allow-listed in `src-tauri/src/ipc.rs`).
 * One row per record, so a large board is many small rows rather than
 * one record near the 2 MiB limit. Every board rule is in the shared
 * `repositories/boardRepository.ts`.
 */

import { containerKey as keyOf, isEntityContainer } from '../../domain/entityMeta';
import type { BoardRecordStore, BoardRepository, StoredBoardRecord } from '../../repositories/board';
import { createBoardRepository, type BoardRepositoryOptions } from '../../repositories/boardRepository';
import { deleteDomainRecord, putDomainRecord, type DesktopDomainRecordStore } from './domainRecordStore';

export function createSqliteBoardRecordStore(store: DesktopDomainRecordStore): BoardRecordStore {
  return {
    async readContainer(containerKey) {
      // The native API reads a namespace at once; the repository reads
      // each container once and then works from memory.
      const rows = await store.read('board');
      return rows
        .filter((row) => isEntityContainer(row.value.container) && keyOf(row.value.container) === containerKey)
        .map((row): StoredBoardRecord => ({ type: row.entityType as StoredBoardRecord['type'], id: row.id, value: row.value }));
    },
    async write(_containerKey, ops) {
      // One native call is one SQLite transaction.
      await store.transact(
        ops.map((op) =>
          op.op === 'put'
            ? putDomainRecord('board', op.type, op.value as unknown as Record<string, unknown>)
            : deleteDomainRecord('board', op.type, op.id),
        ),
      );
    },
  };
}

export function createSqliteBoardRepository(store: DesktopDomainRecordStore, options?: BoardRepositoryOptions): BoardRepository {
  return createBoardRepository(createSqliteBoardRecordStore(store), options);
}
