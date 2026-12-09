import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardStatus, type BoardStatusProps } from './BoardStatus';

const ref = { kind: 'free', id: 'f1' } as const;

function Harness(over: Partial<BoardStatusProps>) {
  const [on, setOn] = React.useState(true);
  const [rules, setRules] = React.useState<string[]>([]);
  return (
    <BoardStatus
      on={on}
      onSwitch={setOn}
      items={[{ text: 'Two cards say opposite things.', refs: [ref] }]}
      at="2026-12-08T10:00:00Z"
      tokens={440}
      busy={false}
      failed={null}
      stale={false}
      onRefresh={() => undefined}
      onShow={() => undefined}
      rules={rules}
      onRules={setRules}
      {...over}
    />
  );
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('the board status box', () => {
  it('a line shows its cards; refresh; rules set by the person; off means nothing is read', () => {
    const onShow = vi.fn();
    const onRefresh = vi.fn();
    render(<Harness onShow={onShow} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByTestId('board-status-item'));
    expect(onShow).toHaveBeenCalledWith(ref);
    fireEvent.click(screen.getByTestId('board-status-refresh'));
    expect(onRefresh).toHaveBeenCalled();
    expect(screen.getByText('Read ' , { exact: false })).toHaveTextContent('440 tokens');

    fireEvent.click(screen.getByTestId('board-status-rules'));
    fireEvent.change(screen.getByTestId('board-status-rules-input'), { target: { value: 'List each PDF\n\n  Note open questions ' } });
    fireEvent.click(screen.getByTestId('board-status-rules-save'));
    expect(screen.getByTestId('board-status-rules')).toHaveTextContent('(2)');

    fireEvent.click(screen.getByTestId('board-status-off'));
    expect(screen.queryByTestId('board-status-item')).toBeNull();
    expect(screen.queryByTestId('board-status-refresh')).toBeNull();
    fireEvent.click(screen.getByTestId('board-status-on'));
    expect(screen.getByTestId('board-status-item')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('board-status-fold'));
    expect(screen.queryByTestId('board-status-item')).toBeNull();
    expect(localStorage.getItem('studykit.boardStatus.folded.v1')).toBe('1');
  });
});
