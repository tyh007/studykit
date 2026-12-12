import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryResearchRepository } from './researchRepository';
import { addPosition, attachEvidence, detachEvidence, openDisagreement, settleDisagreement } from './disagreements';
import { addPoint } from './argument';
import { makeEvidence, makeResearchLocator, makeResearchProject } from '../../domain/__fixtures__/domain-fixtures';

const P = 'p-001';
let repo: MemoryResearchRepository;
let n = 0;
const deps = { userId: 'u-1', idFactory: (p: string) => `${p}-${++n}` };

beforeEach(async () => {
  n = 0;
  repo = new MemoryResearchRepository();
  await repo.transact(async (tx) => {
    tx.putProject(makeResearchProject({ id: P }));
    tx.putEvidence(makeEvidence({ id: 'e-ok', projectId: P, workId: 'w-1', status: 'verified', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 3 }) }));
    tx.putEvidence(makeEvidence({ id: 'e-cand', projectId: P, workId: 'w-1', status: 'candidate', locator: makeResearchLocator({ workId: 'w-1', pageNumber: 4 }) }));
  });
});

describe('disagreements', () => {
  it('records positions backed by checked excerpts and settles with a written outcome', async () => {
    const point = await addPoint(repo, { projectId: P, title: 'Sleep helps memory' });
    const d = await openDisagreement(repo, { projectId: P, claimId: point.id, question: 'Does it hold for older adults?' }, deps);
    const yes = await addPosition(repo, { disagreementId: d.id, stance: 'Yes, the mechanism is general' }, deps);
    const no = await addPosition(repo, { disagreementId: d.id, stance: 'No, only tested in students', holder: 'Supervisor' }, deps);
    expect(no.holder).toBe('Supervisor');

    await expect(attachEvidence(repo, { disagreementId: d.id, positionId: no.id, evidenceId: 'e-cand' })).rejects.toThrow(/only checked/);
    await attachEvidence(repo, { disagreementId: d.id, positionId: no.id, evidenceId: 'e-ok' });
    await attachEvidence(repo, { disagreementId: d.id, positionId: no.id, evidenceId: 'e-ok' });
    expect((await repo.listDisagreementPositions({ disagreementId: d.id })).find((p) => p.id === no.id)?.evidenceIds).toEqual(['e-ok']);

    await expect(settleDisagreement(repo, { disagreementId: d.id, summary: 'Yes', positionId: yes.id }, deps)).rejects.toThrow(/only prevail with evidence/);
    await expect(settleDisagreement(repo, { disagreementId: d.id, summary: ' ', positionId: no.id }, deps)).rejects.toThrow(/write down/);
    const settled = await settleDisagreement(repo, { disagreementId: d.id, summary: 'Narrow the claim to young adults.', positionId: no.id }, deps);
    expect(settled).toMatchObject({ status: 'settled', outcome: { positionId: no.id, settledBy: 'u-1', summary: 'Narrow the claim to young adults.' } });

    // Settled is a record: no more edits.
    await expect(addPosition(repo, { disagreementId: d.id, stance: 'Late view' }, deps)).rejects.toThrow(/kept as a record/);
    await expect(detachEvidence(repo, { disagreementId: d.id, positionId: no.id, evidenceId: 'e-ok' })).rejects.toThrow(/kept as a record/);
  });

  it('settles as “neither / both in part” with only a summary, but never without positions', async () => {
    const d = await openDisagreement(repo, { projectId: P, question: 'Which measure?' }, deps);
    await expect(settleDisagreement(repo, { disagreementId: d.id, summary: 'x', positionId: null }, deps)).rejects.toThrow(/at least one position/);
    await addPosition(repo, { disagreementId: d.id, stance: 'Recall' }, deps);
    expect((await settleDisagreement(repo, { disagreementId: d.id, summary: 'Use both.', positionId: null }, deps)).outcome?.positionId).toBeNull();
    await expect(openDisagreement(repo, { projectId: P, question: ' ' }, deps)).rejects.toThrow(/what is in dispute/);
  });
});

describe('disagreement records', () => {
  it('keeps the point title and a copy of each excerpt on the record', async () => {
    const point = await addPoint(repo, { projectId: P, title: 'Sleep helps memory' });
    const d = await openDisagreement(repo, { projectId: P, claimId: point.id, question: 'Older adults?' }, deps);
    expect(d.pointTitle).toBe('Sleep helps memory');
    const pos = await addPosition(repo, { disagreementId: d.id, stance: 'No' }, deps);
    await attachEvidence(repo, { disagreementId: d.id, positionId: pos.id, evidenceId: 'e-ok' });
    let [p] = await repo.listDisagreementPositions({ disagreementId: d.id });
    expect(p?.citations).toEqual([expect.objectContaining({ evidenceId: 'e-ok', pageNumber: 3 })]);
    await detachEvidence(repo, { disagreementId: d.id, positionId: pos.id, evidenceId: 'e-ok' });
    [p] = await repo.listDisagreementPositions({ disagreementId: d.id });
    expect(p?.citations).toEqual([]);
  });
});
