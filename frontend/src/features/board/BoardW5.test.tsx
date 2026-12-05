/**
 * v0.6 W5: the disagreement card opened, and the snapshot comparison.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardSnapshot } from '../../domain/board';
import { decisionRef, freeRef } from '../../domain/canvas';
import type { Decision } from '../../domain/conversation';
import { plainText } from '../../domain/text';
import { DisagreementReader } from './DisagreementReader';
import { SnapshotCompare } from './SnapshotCompare';
import { EMPTY_BOARD_CONTENT, type BoardContent, type BoardDisagreement, type DisagreementOps } from './content';

afterEach(cleanup);

const content: BoardContent = {
  ...EMPTY_BOARD_CONTENT,
  loaded: true,
  sources: [{ id: 'w1', title: 'Walker 2004', authors: ['Walker'], year: 2004, readable: true }],
  sourcesById: new Map([['w1', { id: 'w1', title: 'Walker 2004', authors: ['Walker'], year: 2004, readable: true }]]),
  excerptsById: new Map([
    ['e-ok', { id: 'e-ok', workId: 'w1', quote: 'Twenty was enough to see the effect', note: '', page: 3, verified: true }],
    ['e-cand', { id: 'e-cand', workId: 'w1', quote: 'Not yet checked', note: '', page: 4, verified: false }],
  ]),
};

const open: BoardDisagreement = {
  id: 'dis-1',
  question: 'Is twenty people enough?',
  claimId: null,
  status: 'open',
  createdBy: 'u-a',
  createdAt: '2026-12-04T10:00:00.000Z',
  fromMessages: ['m1', 'm2'],
  positions: [
    { id: 'pos-a', stance: 'Enough for a pilot', holderId: 'u-a', holder: 'Ana', authorId: 'u-a', fromMessages: ['m1'], evidence: [] },
    { id: 'pos-b', stance: 'Too few', holderId: 'u-b', holder: 'Ben', authorId: 'u-a', fromMessages: ['m2'], evidence: [] },
  ],
};

function ops(overrides: Partial<DisagreementOps> = {}): DisagreementOps {
  return {
    canManage: true,
    canContribute: true,
    raise: vi.fn(async () => ({ kind: 'disagreement' as const, id: 'dis-2' })),
    addPosition: vi.fn(async () => undefined),
    attach: vi.fn(async () => undefined),
    detach: vi.fn(async () => undefined),
    settle: vi.fn(async () => undefined),
    ...overrides,
  };
}

function reader(d: BoardDisagreement, o: DisagreementOps = ops(), extra: { onShowMessage?: (id: string) => void } = {}) {
  return render(
    <DisagreementReader
      disagreement={d}
      content={content}
      names={{ 'u-a': 'Ana', 'u-b': 'Ben' }}
      me="u-a"
      ops={o}
      decisionAt={{ x: 400, y: 0 }}
      onClose={() => undefined}
      {...extra}
    />,
  );
}

describe('a disagreement card, opened', () => {
  it('shows each view, who holds it and the message it came from', () => {
    const onShowMessage = vi.fn();
    reader(open, ops(), { onShowMessage });
    expect(screen.getByTestId('dispute-question').textContent).toBe('Is twenty people enough?');
    const views = screen.getAllByTestId('dispute-view');
    expect(views.map((v) => v.textContent)).toEqual([expect.stringContaining('Enough for a pilot'), expect.stringContaining('Ben’s view')]);
    fireEvent.click(within(views[1]!).getByTestId('dispute-view-message'));
    expect(onShowMessage).toHaveBeenCalledWith('m2');
  });

  it('offers only checked excerpts as evidence', () => {
    const o = ops();
    reader(open, o);
    const select = screen.getAllByTestId('dispute-attach')[0] as HTMLSelectElement;
    expect([...select.options].map((x) => x.value)).toEqual(['', 'e-ok']);
    fireEvent.change(select, { target: { value: 'e-ok' } });
    expect(o.attach).toHaveBeenCalledWith({ disagreementId: 'dis-1', positionId: 'pos-a', evidenceId: 'e-ok' });
  });

  it('only a view with evidence can prevail; settling can make a decision card', async () => {
    const o = ops();
    const backed: BoardDisagreement = {
      ...open,
      positions: [open.positions[0]!, { ...open.positions[1]!, evidence: [{ evidenceId: 'e-ok', quote: 'Twenty was enough', source: 'Walker 2004', page: 3 }] }],
    };
    reader(backed, o);
    const prevails = screen.getByTestId('dispute-prevails') as HTMLSelectElement;
    expect([...prevails.options].map((x) => x.value)).toEqual(['', 'pos-b']);
    fireEvent.change(screen.getByTestId('dispute-summary'), { target: { value: 'Pilot with twenty' } });
    fireEvent.change(prevails, { target: { value: 'pos-b' } });
    fireEvent.click(screen.getByTestId('dispute-settle-save'));
    await waitFor(() => expect(o.settle).toHaveBeenCalledWith({ disagreementId: 'dis-1', summary: 'Pilot with twenty', positionId: 'pos-b', decide: true, at: { x: 400, y: 0 } }));
  });

  it('a settled disagreement keeps its outcome on record, and cannot be changed', () => {
    const settled: BoardDisagreement = {
      ...open,
      status: 'settled',
      outcome: { summary: 'Pilot with twenty', positionId: null, settledBy: 'u-b', settledAt: '2026-12-04T11:00:00.000Z' },
      decisionId: 'dec-1',
    };
    const onShowDecision = vi.fn();
    render(
      <DisagreementReader
        disagreement={settled}
        content={content}
        names={{ 'u-a': 'Ana', 'u-b': 'Ben' }}
        me="u-a"
        ops={ops()}
        decisionAt={{ x: 0, y: 0 }}
        onClose={() => undefined}
        onShowDecision={onShowDecision}
      />,
    );
    expect(screen.getByTestId('dispute-outcome').textContent).toContain('Settled by Ben on 2026-12-04');
    expect(screen.queryByTestId('dispute-settle')).toBeNull();
    expect(screen.queryByTestId('dispute-add-view')).toBeNull();
    expect(screen.queryByTestId('dispute-attach')).toBeNull();
    fireEvent.click(screen.getByTestId('dispute-decision'));
    expect(onShowDecision).toHaveBeenCalledWith('dec-1');
  });

  it('a commenter can add a view but not settle', () => {
    reader(open, ops({ canManage: false }));
    expect(screen.getByTestId('dispute-add-view')).toBeTruthy();
    expect(screen.queryByTestId('dispute-add-holder')).toBeNull();
    expect(screen.queryByTestId('dispute-settle')).toBeNull();
    expect(screen.getByText('The project owner or an editor settles disagreements.')).toBeTruthy();
  });
});

describe('what changed since a snapshot', () => {
  const snapshot = (id: string, takenAt: string, items: BoardSnapshot['items'], decisionIds: string[]): BoardSnapshot =>
    ({ id, takenAt, label: id, items, decisionIds, headSeq: null }) as unknown as BoardSnapshot;
  const decisions = [
    { id: 'dec-old', statement: plainText('Use method A'), status: 'overturned' },
    { id: 'dec-new', statement: plainText('Use method B'), status: 'active' },
  ] as unknown as Decision[];

  it('reads the change in words, and leads to a card still on the board', () => {
    const onShowCard = vi.fn();
    const snaps = [
      snapshot(
        'Meeting 1',
        '2026-12-01T10:00:00.000Z',
        [
          { ref: freeRef('c1'), x: 0, y: 0, title: 'Sample 20 people' },
          { ref: freeRef('c2'), x: 400, y: 0, title: 'Pilot first' },
          { ref: { kind: 'disagreement', id: 'dis-1' }, x: 0, y: 400, title: 'Is twenty enough?', state: 'open' },
        ],
        ['dec-old'],
      ),
    ];
    render(
      <SnapshotCompare
        snapshots={snaps}
        now={{
          items: [
            { ref: freeRef('c1'), x: 0, y: 0, title: 'Sample 40 people' },
            { ref: { kind: 'disagreement', id: 'dis-1' }, x: 0, y: 400, title: 'Is twenty enough?', state: 'settled' },
          ],
          decisionIds: ['dec-new'],
        }}
        decisions={decisions}
        onBoard={() => true}
        onShowCard={onShowCard}
        onClose={() => undefined}
      />,
    );
    expect(screen.getByTestId('compare-decided').textContent).toContain('Use method B');
    expect(screen.getByTestId('compare-overturned').textContent).toContain('Use method A');
    expect(screen.getByTestId('compare-state').textContent).toContain('Is twenty enough?: open → settled');
    expect(screen.getByTestId('compare-reworded').textContent).toContain('“Sample 20 people” → “Sample 40 people”');
    expect(screen.getByTestId('compare-removed').textContent).toContain('Pilot first');
    expect(screen.queryByTestId('compare-added')).toBeNull();
    fireEvent.click(within(screen.getByTestId('compare-decided')).getByRole('button'));
    expect(onShowCard).toHaveBeenCalledWith(decisionRef('dec-new'));
  });

  it('compares two snapshots, and says when nothing changed', () => {
    const items = [{ ref: freeRef('c1'), x: 0, y: 0, title: 'One' }];
    render(
      <SnapshotCompare
        snapshots={[snapshot('s1', '2026-12-01T10:00:00.000Z', items, []), snapshot('s2', '2026-12-02T10:00:00.000Z', items, [])]}
        now={{ items: [], decisionIds: [] }}
        decisions={[]}
        onBoard={() => false}
        onShowCard={() => undefined}
        onClose={() => undefined}
      />,
    );
    // From the latest snapshot to now: the card went.
    expect(screen.getByTestId('compare-removed').textContent).toContain('One');
    fireEvent.change(screen.getByTestId('board-compare-from'), { target: { value: 's1' } });
    fireEvent.change(screen.getByTestId('board-compare-to'), { target: { value: 's2' } });
    expect(screen.getByTestId('board-compare-same')).toBeTruthy();
  });
});
