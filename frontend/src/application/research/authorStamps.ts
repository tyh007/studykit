/**
 * v0.6 (plan §7.0, W2): every source, excerpt, point and relation
 * written from now on records who created it, who last changed it, and
 * that it is shared with the project. Wraps the research repository
 * once, where it is built, so no use case has to remember to do it.
 *
 * A record that already exists keeps its creator (or, for records from
 * before W2, stays without one: we never guess an author). A record is
 * new when its `createdAt` equals its `updatedAt`.
 */

import type { AuthorStamp } from '../../domain/research';
import type { ResearchRepository, ResearchRepositoryTransaction } from './researchRepository';
import { transactAsIs } from '../sync/researchRecording';

const STAMPED = new Set<keyof ResearchRepositoryTransaction>([
  'putWork',
  'putEvidence',
  'putClaim',
  'putLink',
  // v0.6 W4: writing is shared too; each paragraph knows who last changed it (plan §7.6).
  'putOutput',
  'putOutputSection',
  'putOutputStatement',
  'putStatementSupport',
  'putStatementCitation',
]);

export function stampAuthor<T extends AuthorStamp & { readonly createdAt: string; readonly updatedAt: string }>(entity: T, userId: string): T {
  const isNew = entity.createdAt === entity.updatedAt;
  return {
    ...entity,
    ...(entity.createdBy === undefined && isNew ? { createdBy: userId } : {}),
    updatedBy: userId,
    visibility: entity.visibility ?? 'shared',
  };
}

function stampingTx(tx: ResearchRepositoryTransaction, userId: string): ResearchRepositoryTransaction {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof value !== 'function') return value;
      if (STAMPED.has(prop as keyof ResearchRepositoryTransaction)) {
        return (entity: AuthorStamp & { createdAt: string; updatedAt: string }) => (value as (e: unknown) => unknown).call(target, stampAuthor(entity, userId));
      }
      return (value as (...args: unknown[]) => unknown).bind(target);
    },
  });
}

/** The same repository, stamping authors on every write by `currentUser()`. */
export function withAuthorStamps<R extends ResearchRepository>(repository: R, currentUser: () => string): R {
  return new Proxy(repository, {
    get(target, prop, receiver) {
      if (prop === 'transact') {
        return <T,>(fn: (tx: ResearchRepositoryTransaction) => T | Promise<T>) => target.transact((tx) => fn(stampingTx(tx, currentUser())));
      }
      // Records from other members keep the author they came with (W3).
      if (prop === 'transactAsIs') {
        return <T,>(fn: (tx: ResearchRepositoryTransaction) => T | Promise<T>) => transactAsIs(target, fn);
      }
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
