import { describe, expect, it } from 'vitest';
import { createKnowledgeResolver } from './knowledgeResolver';
import { MemoryResearchRepository } from '../research/researchRepository';
import { MemoryCanvasRepository } from '../../repositories/memoryCanvasRepository';
import { knowledgeRef, placementId } from '../../domain/canvas';
import { makeClaim, makeEvidence, makeWork } from '../../domain/__fixtures__/domain-fixtures';

const T = '2025-01-01T00:00:00.000Z';

describe('canvas cards show the current text of what they point at (desktop store)', () => {
  it('sources, excerpts and points resolve; a rejected or deleted one shows as lost', async () => {
    const research = new MemoryResearchRepository();
    await research.transact(async (tx) => {
      tx.putWork(makeWork({ id: 'w-1', title: 'Walker', year: 2004 }));
      tx.putEvidence(makeEvidence({ id: 'e-1', workId: 'w-1', exactQuote: 'Recall improved.', userInterpretation: 'Sleep helps recall', status: 'verified' }));
      tx.putEvidence(makeEvidence({ id: 'e-2', workId: 'w-1', exactQuote: 'Nope.', userInterpretation: '', status: 'rejected' }));
      tx.putClaim(makeClaim({ id: 'c-1', title: 'Sleep helps memory', body: '' }));
    });
    const canvas = new MemoryCanvasRepository({ resolveKnowledge: createKnowledgeResolver({ research }) });
    const viewId = 'canvas-p';
    const refs = [knowledgeRef('w-1', 'source'), knowledgeRef('e-1', 'evidence'), knowledgeRef('e-2', 'evidence'), knowledgeRef('c-1', 'claim'), knowledgeRef('gone', 'claim')];
    await canvas.transact((tx) => {
      tx.putView({ id: viewId, container: { workspaceId: null, mode: 'research', kind: 'project', id: 'p' }, title: 'Canvas', mode: 'spatial', viewport: { x: 0, y: 0, zoom: 1 }, createdAt: T, updatedAt: T });
      for (const ref of refs) {
        tx.putPlacement({ id: placementId(viewId, ref), viewId, ref, x: 0, y: 0, width: 240, height: 120, collapsed: false, focus: false, missing: false, updatedAt: T });
      }
    });
    const snap = await canvas.getViewSnapshot(viewId);
    const shown = refs.map((r) => {
      const n = snap.nodes.get(`knowledge:${r.id}`)!;
      return [n.body, n.missing];
    });
    expect(shown).toEqual([
      ['Walker (2004)', false],
      ['Sleep helps recall', false],
      ['Nope.', true],
      ['Sleep helps memory', false],
      ['', true],
    ]);
  });
});
