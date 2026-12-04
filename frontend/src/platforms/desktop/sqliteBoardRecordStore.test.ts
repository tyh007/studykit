import { describe, expect, it } from 'vitest';
import { describeBoardRepositoryContract } from '../../repositories/__test-helpers__/boardRepositoryContract';
import { openBoard } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { DesktopDomainRecordStore } from './domainRecordStore';
import { createSqliteBoardRecordStore, createSqliteBoardRepository } from './sqliteBoardRecordStore';
import {
  type DomainRecordRow,
  type DomainTransactPayload,
  type KnowledgeObjectRow,
  type TransactPayload,
  type WorkspaceClient,
  WorkspaceIpcError,
} from './workspaceClient';

/** Stands in for the native `domain_records` table: all ops of one call
 *  land together or not at all, like the SQLite transaction. */
class RecordClient implements WorkspaceClient {
  readonly hasTauriRuntime = true;
  readonly rows = new Map<string, DomainRecordRow>();
  failNextWrite = false;
  async transactDomainRecords(payload: DomainTransactPayload): Promise<void> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new WorkspaceIpcError({ kind: 'STUDYKIT_DB_UNUSABLE', message: 'disk full' });
    }
    for (const operation of payload.operations) {
      if (operation.op === 'put') {
        const row = operation.row;
        this.rows.set(`${row.namespace}/${row.entity_type}/${row.id}`, row);
      } else {
        this.rows.delete(`${operation.namespace}/${operation.entity_type}/${operation.id}`);
      }
    }
  }
  async readDomainRecords(namespace: string): Promise<readonly DomainRecordRow[]> {
    return [...this.rows.values()].filter((row) => row.namespace === namespace);
  }
  async chooseAndCreateWorkspace(): Promise<never> { throw new Error('unused'); }
  async chooseAndOpenWorkspace(): Promise<never> { throw new Error('unused'); }
  async reopenLastWorkspace(): Promise<never> { throw new Error('unused'); }
  async closeWorkspace(): Promise<void> {}
  async getWorkspaceHealth(): Promise<never> { throw new Error('unused'); }
  async readObject(): Promise<KnowledgeObjectRow | null> { return null; }
  async readAllObjects(): Promise<readonly KnowledgeObjectRow[]> { return []; }
  async transact(_payload: TransactPayload): Promise<void> {}
}

describeBoardRepositoryContract('desktop SQLite domain records', () => {
  const client = new RecordClient();
  return {
    store: createSqliteBoardRecordStore(new DesktopDomainRecordStore(client)),
    failNextWrite: () => { client.failNextWrite = true; },
    seedRaw: async (_key, type, id, value) => {
      client.rows.set(`board/${type}/${id}`, {
        namespace: 'board', entity_type: type, id, payload: JSON.stringify(value), updated_at: '2026-12-02T10:00:00.000Z',
      });
    },
  };
});

describe('desktop board storage', () => {
  it('writes one row per record in the board namespace', async () => {
    const client = new RecordClient();
    const repository = createSqliteBoardRepository(new DesktopDomainRecordStore(client));
    await openBoard({ repository, actor: userActor('u1') }, projectContainer('ws', 'p1'));
    expect([...client.rows.values()].map((r) => [r.namespace, r.entity_type])).toEqual([['board', 'board']]);
  });
});
