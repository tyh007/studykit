/**
 * v0.6 W3: two devices sharing a project through a small stand-in for
 * the server (numbered ops, current state, the card-text conflict rule).
 * The server's own rules are tested in `backend/tests/shared-sync.test.js`.
 */

import { describe, expect, it } from 'vitest';
import { EntitySync, type EntityOp, type RemoteEntityOp } from './entitySync';
import { withWriteRecording } from './researchRecording';
import { withAuthorStamps } from '../research/authorStamps';
import { MemoryResearchRepository } from '../research/researchRepository';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard, editFreeCardText, openBoard, removeItems } from '../board/boardUseCases';
import type { FreeCard } from '../../domain/board';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { readText } from '../../domain/text';
import { makeClaim, makeResearchProject, makeWork } from '../../domain/__fixtures__/domain-fixtures';
import type { EntitySnapshot } from '../../lib/collab-api';
import { KeptAsideStore } from './keptAside';
import { addSection, createOutput, updateStatement } from '../output/outputUseCases';
import { insertParagraph } from '../output/writingUseCases';

const P = 'p1';
const C = projectContainer(null, P);

interface Logged {
  readonly seq: number;
  readonly clientId: string;
  readonly kind: string;
  readonly payload: string;
  readonly actor: string;
}

class FakeServer {
  readonly log: Logged[] = [];
  readonly state = new Map<string, { type: string; id: string; payload: string | null; rev: number; actor: string; deleted: boolean }>();
  private n = 0;

  push(clientId: string, userId: string, ops: readonly EntityOp[]) {
    const sent: { id: string; kind: string; payload: string }[] = [];
    const revs: { id: string; type: string; entityId: string; seq: number }[] = [];
    const conflicts: { id: string; type: string; entityId: string; current: unknown; rev: number }[] = [];
    for (const op of ops) {
      const id = `op${(this.n += 1)}`;
      const payload = JSON.stringify(op.payload);
      sent.push({ id, kind: op.kind, payload });
      const type = op.payload.type;
      const entityId = 'entity' in op.payload ? op.payload.entity.id : op.payload.id;
      const key = `${type}|${entityId}`;
      const cur = this.state.get(key);
      const seq = this.log.length + 1;
      if (
        op.kind === 'entity-saved' &&
        (type === 'board/free_card' || type === 'research/output_statement') &&
        cur &&
        !cur.deleted &&
        op.baseVersion !== undefined &&
        op.baseVersion !== cur.rev &&
        cur.actor !== userId
      ) {
        this.log.push({ seq, clientId, kind: 'entity-conflict', payload, actor: userId });
        conflicts.push({ id, type, entityId, current: JSON.parse(cur.payload!), rev: cur.rev });
        continue;
      }
      this.log.push({ seq, clientId, kind: op.kind, payload, actor: userId });
      const entity = 'entity' in op.payload ? JSON.stringify(op.payload.entity) : null;
      this.state.set(key, { type, id: entityId, payload: entity, rev: seq, actor: userId, deleted: op.kind === 'entity-removed' });
      revs.push({ id, type, entityId, seq });
    }
    return { sent, revs, conflicts };
  }

  pull(clientId: string, since: number): { ops: RemoteEntityOp[]; cursor: number } {
    const rows = this.log.filter((e) => e.seq > since && e.clientId !== clientId);
    return {
      ops: rows.map((e) => ({ kind: e.kind, payload: e.payload, seq: e.seq, actorUserId: e.actor })),
      cursor: rows.length ? rows[rows.length - 1]!.seq : since,
    };
  }

  snapshot(): EntitySnapshot {
    const rows = [...this.state.values()];
    const head = { seq: this.log.length, hash: 'h', verifiedFrom: 1, genesis: 'g' };
    return {
      entities: rows.filter((r) => !r.deleted).map((r) => ({ type: r.type, id: r.id, payload: r.payload!, rev: r.rev, createdByUserId: null, lastActorUserId: r.actor })),
      removed: rows.filter((r) => r.deleted).map((r) => ({ type: r.type, id: r.id, rev: r.rev })),
      cursor: `s:${head.seq}`,
      head,
    };
  }
}

function device(userId: string, server: FakeServer, role = 'editor', kept = new KeptAsideStore(`test.kept.${userId}`)) {
  const sync = new EntitySync(kept);
  const board = createBoardRepository(createInMemoryBoardRecordStore(), { recorder: sync.boardRecorder });
  const research = withAuthorStamps(
    withWriteRecording(new MemoryResearchRepository(), (w) => sync.recordResearchWrites(w)),
    () => userId,
  );
  sync.setTargets({ board, research });
  sync.setRoles([{ projectId: P, role }]);
  const outbox: EntityOp[] = [];
  sync.connect((op) => outbox.push(op), userId);
  const clientId = `c-${userId}`;
  let cursor = 0;
  return {
    sync,
    board,
    research,
    outbox,
    deps: { repository: board, actor: userActor(userId) },
    async push() {
      const ops = outbox.splice(0);
      const result = server.push(clientId, userId, ops);
      await sync.onPushed(P, result.sent, result);
      return result;
    },
    async pull() {
      const { ops, cursor: next } = server.pull(clientId, cursor);
      cursor = next;
      return sync.applyRemote(P, ops);
    },
    startFrom(snapshot: EntitySnapshot) {
      cursor = snapshot.head.seq;
      return sync.bootstrap(P, snapshot);
    },
  };
}

describe('application/sync/entitySync', () => {
  it('writes made before the roles are known wait for them', async () => {
    const sync = new EntitySync();
    const board = createBoardRepository(createInMemoryBoardRecordStore(), { recorder: sync.boardRecorder });
    const sent: EntityOp[] = [];
    sync.connect((op) => sent.push(op), 'u-a');
    await addFreeCard({ repository: board, actor: userActor('u-a') }, C, { x: 0, y: 0, text: 'early' });
    expect(sent).toEqual([]);
    sync.setRoles([{ projectId: P, role: 'editor' }]);
    expect(sent.map((o) => o.payload.type)).toEqual(['board/free_card', 'board/item']);
  });

  it('a card added on one device appears on the other; the board record and private cards stay home', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const b = device('u-b', server);
    await openBoard(a.deps, C);
    await addFreeCard(a.deps, C, { x: 10, y: 20, text: 'Sleep helps memory' });
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'just mine', visibility: 'private' });
    expect(a.outbox.map((o) => o.payload.type)).toEqual(['board/free_card', 'board/item']);
    await a.push();
    expect(await b.pull()).toBe(2);
    const state = await b.board.load(C);
    expect(state.freeCards.map((c) => readText(c.text))).toEqual(['Sleep helps memory']);
    expect(state.items[0]).toMatchObject({ x: 10, y: 20 });
    // Applying it here sends nothing back.
    expect(b.outbox).toEqual([]);
  });

  it('nothing is sent for a project that is not shared, or by a role that cannot write', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    a.sync.setRole(P, null);
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'not shared yet' });
    expect(a.outbox).toEqual([]);
    a.sync.setRole(P, 'viewer');
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'viewer' });
    expect(a.outbox).toEqual([]);
    a.sync.setRole(P, 'supervisor');
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'supervisor' });
    expect(a.outbox).toEqual([]);
  });

  it('an older remote change never undoes a newer one already here', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const b = device('u-b', server);
    const { card } = await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'v1' });
    await a.push();
    await b.pull();
    // B edits; A edits after (and its push lands later).
    await editFreeCardText(b.deps, C, card.id, 'from B');
    await b.push();
    await a.pull();
    await editFreeCardText(a.deps, C, card.id, 'from A');
    await a.push();
    // A's pull brings nothing older over its own text.
    await a.pull();
    expect(readText((await a.board.load(C)).freeCards[0]!.text)).toBe('from A');
    await b.pull();
    expect(readText((await b.board.load(C)).freeCards[0]!.text)).toBe('from A');
  });

  it('a removal reaches the other device', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const b = device('u-b', server);
    const { item } = await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'temporary' });
    await a.push();
    await b.pull();
    await removeItems(b.deps, C, [item.id]);
    expect(b.outbox.map((o) => o.kind)).toEqual(['entity-removed', 'entity-removed']);
    await b.push();
    await a.pull();
    const state = await a.board.load(C);
    expect([state.items.length, state.freeCards.length]).toEqual([0, 0]);
  });

  it('points and sources sync; a source keeps the other projects it is in here', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const b = device('u-b', server);
    const claim = makeClaim({ id: 'cl1', projectId: P, createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-04T10:00:00.000Z' });
    const work = makeWork({ id: 'w1', projectIds: [P, 'a-private-project'] });
    await b.research.transact((tx) => tx.putWork(makeWork({ id: 'w1', projectIds: ['b-other'] })));
    b.outbox.length = 0;
    await a.research.transact((tx) => {
      tx.putWork(work);
      tx.putClaim(claim);
    });
    expect(a.outbox.map((o) => [o.payload.type, (o.payload as { entity: { updatedBy?: string } }).entity.updatedBy])).toEqual([
      ['research/work', 'u-a'],
      ['research/claim', 'u-a'],
    ]);
    await a.push();
    await b.pull();
    expect((await b.research.getClaim('cl1'))?.createdBy).toBe('u-a');
    expect((await b.research.getWork('w1'))?.projectIds).toEqual(['b-other', P]);
    expect(b.outbox).toEqual([]);

    await a.research.transact((tx) => tx.deleteWork('w1'));
    await a.push();
    await b.pull();
    expect((await b.research.getWork('w1'))?.projectIds).toEqual(['b-other']);
  });

  it('card text changed by someone else meanwhile: the card shows theirs, mine waits to be chosen', async () => {
    const server = new FakeServer();
    const kept = new KeptAsideStore('test.kept.card');
    kept.reset();
    const a = device('u-a', server, 'editor', kept);
    const b = device('u-b', server);
    const { card } = await addFreeCard(a.deps, C, { x: 100, y: 100, text: 'start' });
    await a.push();
    await b.pull();
    // Both edit from the same version; B's arrives first.
    await editFreeCardText(b.deps, C, card.id, 'B version');
    await editFreeCardText(a.deps, C, card.id, 'A version');
    await b.push();
    const result = await a.push();
    expect(result.conflicts).toHaveLength(1);
    const state = await a.board.load(C);
    // No second card: the one card shows B's text.
    expect(state.freeCards.map((c) => readText(c.text))).toEqual(['B version']);
    expect(state.items).toHaveLength(1);
    const entry = kept.forEntity(P, 'board/free_card', card.id)!;
    expect(readText((entry.mine as unknown as FreeCard).text)).toBe('A version');
    expect(entry.theirsBy).toBe('u-b');
    expect(a.outbox).toEqual([]);

    // A chooses theirs: nothing changes, the kept text goes.
    kept.resolve(P, 'board/free_card', card.id);
    expect(kept.list(P)).toEqual([]);
  });

  it('card saved with the same words as theirs: nothing to choose', async () => {
    const server = new FakeServer();
    const kept = new KeptAsideStore('test.kept.same');
    kept.reset();
    const a = device('u-a', server, 'editor', kept);
    const b = device('u-b', server);
    const { card } = await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'start' });
    await a.push();
    await b.pull();
    await editFreeCardText(b.deps, C, card.id, 'same');
    await editFreeCardText(a.deps, C, card.id, 'same');
    await b.push();
    await a.push();
    expect(kept.list(P)).toEqual([]);
  });

  it('writing syncs; a paragraph changed by someone else meanwhile shows theirs and keeps mine aside (W4)', async () => {
    const server = new FakeServer();
    const kept = new KeptAsideStore('test.kept.w4');
    kept.reset();
    const a = device('u-a', server, 'editor', kept);
    const b = device('u-b', server);
    await a.research.transact(async (tx) => tx.putProject(makeResearchProject({ id: P })));
    const output = await createOutput(a.research, { projectId: P, title: 'Text' });
    const section = await addSection(a.research, { outputId: output.id, title: 'One' });
    const para = await insertParagraph(a.research, { sectionId: section.id, after: null, body: 'start' });
    const sent = a.outbox.map((o) => o.payload.type);
    expect(sent).toEqual(expect.arrayContaining(['research/output', 'research/output_section', 'research/output_statement']));
    await a.push();
    await b.pull();
    expect((await b.research.getOutputStatement(para.id))?.body).toBe('start');
    // Both change it from the same version; B's arrives first.
    await updateStatement(b.research, { statementId: para.id, body: 'B wrote' });
    await updateStatement(a.research, { statementId: para.id, body: 'A wrote' });
    await b.push();
    const result = await a.push();
    expect(result.conflicts).toHaveLength(1);
    // The text shows B's version; A's is kept until A chooses.
    expect((await a.research.getOutputStatement(para.id))?.body).toBe('B wrote');
    const entry = kept.forEntity(P, 'research/output_statement', para.id)!;
    expect(entry.theirsBy).toBe('u-b');
    expect((entry.mine as { body: string }).body).toBe('A wrote');
    expect((entry.theirs as { body: string }).body).toBe('B wrote');
    // Nothing more is sent for it until A chooses.
    expect(a.outbox).toEqual([]);
    kept.resolve(P, 'research/output_statement', para.id);
    expect(kept.list(P)).toEqual([]);
  });

  it('a device starting over loads the current state, then sends only its own unseen records', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const gone = await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'removed later' });
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'kept' });
    await a.push();
    await removeItems(a.deps, C, [gone.item.id]);
    await a.push();

    // B has an old copy of the removed card, one of its own never sent, and one by someone else.
    const b = device('u-b', server);
    b.sync.setRole(P, null);
    await b.board.transact(C, (tx) => {
      tx.save('free_card', { ...gone.card, updatedBy: gone.card.updatedBy });
      tx.save('item', gone.item);
    });
    await addFreeCard(b.deps, C, { x: 5, y: 5, text: 'B offline' });
    await addFreeCard({ ...b.deps, actor: userActor('u-c') }, C, { x: 5, y: 5, text: 'by C' });
    b.sync.setRole(P, 'editor');

    await b.startFrom(server.snapshot());
    const texts = (await b.board.load(C)).freeCards.map((c) => readText(c.text)).sort();
    expect(texts).toEqual(['B offline', 'by C', 'kept']);
    expect(await b.sync.seed(P)).toBe(2);
    expect(b.outbox.map((o) => o.payload.type)).toEqual(['board/free_card', 'board/item']);
    expect(b.outbox.every((o) => (o.payload as unknown as { entity: { createdBy: { userId: string } } }).entity.createdBy.userId === 'u-b')).toBe(true);
    // Once per session.
    expect(await b.sync.seed(P)).toBe(0);
  });

  it('a card that arrives before its place on the board waits for it', async () => {
    const server = new FakeServer();
    const a = device('u-a', server);
    const b = device('u-b', server);
    await addFreeCard(a.deps, C, { x: 0, y: 0, text: 'split' });
    await a.push();
    const all = server.pull('c-u-b', 0).ops;
    expect(await b.sync.applyRemote(P, all.slice(0, 1))).toBe(0);
    expect((await b.board.load(C)).freeCards).toEqual([]);
    expect(await b.sync.applyRemote(P, all.slice(1))).toBe(2);
    expect((await b.board.load(C)).freeCards).toHaveLength(1);
  });
});
