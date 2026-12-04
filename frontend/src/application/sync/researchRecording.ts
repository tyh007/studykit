/**
 * v0.6 W3 (ADR-005 §6): report every committed write of a synced
 * research record (point, excerpt, relation, source, and from W4 the
 * writing: document, section, paragraph, support, citation) so the outbox can
 * send it to the project's other members.
 *
 * Wraps the research repository where it is built, under the author
 * stamping (`withAuthorStamps`), so what is reported is what was stored.
 * A write applied from another member goes through `transactAsIs`: not
 * stamped with the local user, not reported back.
 */

import type { ResearchRepository, ResearchRepositoryTransaction } from '../research/researchRepository';

export type ResearchSyncType =
  | 'research/claim'
  | 'research/evidence'
  | 'research/link'
  | 'research/work'
  // v0.6 W4: writing (plan §7.6).
  | 'research/output'
  | 'research/output_section'
  | 'research/output_statement'
  | 'research/statement_support'
  | 'research/statement_citation';

export type ResearchWrite =
  | { readonly op: 'save'; readonly type: ResearchSyncType; readonly entity: { readonly id: string } & Record<string, unknown> }
  | { readonly op: 'remove'; readonly type: ResearchSyncType; readonly id: string };

const PUTS: Partial<Record<keyof ResearchRepositoryTransaction, ResearchSyncType>> = {
  putClaim: 'research/claim',
  putEvidence: 'research/evidence',
  putLink: 'research/link',
  putWork: 'research/work',
  putOutput: 'research/output',
  putOutputSection: 'research/output_section',
  putOutputStatement: 'research/output_statement',
  putStatementSupport: 'research/statement_support',
  putStatementCitation: 'research/statement_citation',
};
const DELETES: Partial<Record<keyof ResearchRepositoryTransaction, ResearchSyncType>> = {
  deleteClaim: 'research/claim',
  deleteEvidence: 'research/evidence',
  deleteLink: 'research/link',
  deleteWork: 'research/work',
  deleteOutput: 'research/output',
  deleteOutputSection: 'research/output_section',
  deleteOutputStatement: 'research/output_statement',
  deleteStatementSupport: 'research/statement_support',
  deleteStatementCitation: 'research/statement_citation',
};

export interface TransactAsIs {
  /** Write without stamping or reporting: for records received from other members. */
  transactAsIs<T>(fn: (tx: ResearchRepositoryTransaction) => T | Promise<T>): Promise<T>;
}

function recordingTx(tx: ResearchRepositoryTransaction, writes: ResearchWrite[]): ResearchRepositoryTransaction {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') return value;
      const fn = value as (...args: unknown[]) => unknown;
      const put = PUTS[prop as keyof ResearchRepositoryTransaction];
      if (put) {
        return (entity: { id: string } & Record<string, unknown>) => {
          fn.call(target, entity);
          writes.push({ op: 'save', type: put, entity: structuredClone(entity) });
        };
      }
      const del = DELETES[prop as keyof ResearchRepositoryTransaction];
      if (del) {
        return (id: string) => {
          fn.call(target, id);
          writes.push({ op: 'remove', type: del, id });
        };
      }
      return fn.bind(target);
    },
  });
}

/** The same repository, telling `record` what each committed transaction wrote. */
export function withWriteRecording<R extends ResearchRepository>(repository: R, record: (writes: readonly ResearchWrite[]) => void): R & TransactAsIs {
  return new Proxy(repository, {
    get(target, prop, receiver) {
      if (prop === 'transact') {
        return async <T,>(fn: (tx: ResearchRepositoryTransaction) => T | Promise<T>) => {
          const writes: ResearchWrite[] = [];
          const result = await target.transact((tx) => fn(recordingTx(tx, writes)));
          if (writes.length > 0) {
            try {
              record(writes);
            } catch (error) {
              // Recording must never undo a stored write.
              console.error('Research write recorder failed:', error);
            }
          }
          return result;
        };
      }
      if (prop === 'transactAsIs') return target.transact.bind(target);
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as R & TransactAsIs;
}

/** Write without stamping or reporting, if the repository can; else a plain transaction. */
export function transactAsIs<T>(repository: ResearchRepository, fn: (tx: ResearchRepositoryTransaction) => T | Promise<T>): Promise<T> {
  const r = repository as ResearchRepository & Partial<TransactAsIs>;
  return typeof r.transactAsIs === 'function' ? r.transactAsIs(fn) : repository.transact(fn);
}
