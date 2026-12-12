import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OthersPointers, POINTER_SHOWN_MS } from './OthersPointers';
import type { BoardPointer, BoardPointers } from './content';

function source(initial: BoardPointer[]) {
  let list = initial;
  const listeners = new Set<() => void>();
  const pointers: BoardPointers = {
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    get: () => list,
    send: () => undefined,
  };
  return { pointers, set: (next: BoardPointer[]) => { list = next; listeners.forEach((l) => l()); } };
}

describe('OthersPointers', () => {
  it('shows the others on this board, with their names, where they point', () => {
    const now = Date.now();
    const s = source([
      { userId: 'a', displayName: 'Ana', boardId: 'b1', x: 10, y: 20, at: now },
      { userId: 'c', displayName: 'Cai', boardId: 'other', x: 0, y: 0, at: now },
      { userId: 'd', displayName: 'Dee', boardId: 'b1', x: 0, y: 0, at: now - POINTER_SHOWN_MS - 1 },
    ]);
    render(<OthersPointers pointers={s.pointers} boardId="b1" viewport={{ x: 5, y: 5, zoom: 2 }} />);
    const shown = screen.getAllByTestId('board-pointer');
    expect(shown).toHaveLength(1);
    expect(shown[0].textContent).toBe('Ana');
    expect(shown[0].style.transform).toBe('translate(10px, 30px)');
    act(() => s.set([]));
    expect(screen.queryByTestId('board-pointers')).toBeNull();
  });
});
