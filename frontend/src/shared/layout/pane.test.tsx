import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COLLAPSE_SLACK,
  defaultLayout,
  dragLayout,
  nudgeLayout,
  readLayout,
  toggleLayout,
  usePaneLayout,
  writeLayout,
  type PaneSpec,
} from './pane';
import { PaneSeparator } from './PaneSeparator';

const SPEC: PaneSpec = { id: 'test.pane', defaultWidth: 280, min: 160, max: 460, collapsible: true, collapsedAtOrBelow: 960 };
const OPEN = { width: 300, collapsed: false };

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('pane rules', () => {
  it('a drag stays between min and max, and collapses only well below min, keeping the width', () => {
    expect(dragLayout(SPEC, OPEN, 900)).toEqual({ width: 460, collapsed: false });
    expect(dragLayout(SPEC, OPEN, 150)).toEqual({ width: 160, collapsed: false });
    expect(dragLayout(SPEC, OPEN, 160 - COLLAPSE_SLACK - 1)).toEqual({ width: 300, collapsed: true });
    // Dragged back out from collapsed: opens at the dragged width.
    expect(dragLayout(SPEC, { width: 300, collapsed: true }, 200)).toEqual({ width: 200, collapsed: false });
    expect(dragLayout({ ...SPEC, collapsible: false }, OPEN, 0)).toEqual({ width: 160, collapsed: false });
  });

  it('keys resize without collapsing; Enter collapses and opens again at the same width', () => {
    expect(nudgeLayout(SPEC, OPEN, -500)).toEqual({ width: 160, collapsed: false });
    expect(nudgeLayout(SPEC, { width: 300, collapsed: true }, -16)).toEqual({ width: 300, collapsed: true });
    expect(nudgeLayout(SPEC, { width: 300, collapsed: true }, 16)).toEqual({ width: 300, collapsed: false });
    const closed = toggleLayout(SPEC, OPEN);
    expect(closed).toEqual({ width: 300, collapsed: true });
    expect(toggleLayout(SPEC, closed)).toEqual(OPEN);
  });

  it('starts collapsed in a narrow window only when the pane says so', () => {
    expect(defaultLayout(SPEC, 960)).toEqual({ width: 280, collapsed: true });
    expect(defaultLayout(SPEC, 1280)).toEqual({ width: 280, collapsed: false });
    expect(defaultLayout({ ...SPEC, collapsedAtOrBelow: undefined }, 600).collapsed).toBe(false);
  });

  it('is kept per device; bad or out-of-range saved values are repaired or ignored', () => {
    writeLayout(SPEC, { width: 333, collapsed: true });
    expect(readLayout(SPEC)).toEqual({ width: 333, collapsed: true });
    localStorage.setItem('studykit.pane.test.pane', JSON.stringify({ w: 9999 }));
    expect(readLayout(SPEC)).toEqual({ width: 460, collapsed: false });
    localStorage.setItem('studykit.pane.test.pane', 'not json');
    expect(readLayout(SPEC)).toBeNull();
  });
});

function Harness() {
  const [layout, setLayout] = usePaneLayout(SPEC);
  return (
    <div>
      <PaneSeparator spec={SPEC} layout={layout} onLayout={setLayout} paneSide="left" name="Sources" testId="sep" />
      <output data-testid="out">{`${layout.width}${layout.collapsed ? ' collapsed' : ''}`}</output>
    </div>
  );
}

const pointer = { pointerId: 1, button: 0, pointerType: 'mouse' } as const;

describe('pane separator', () => {
  it('is a labelled, focusable separator with its value', () => {
    render(<Harness />);
    const sep = screen.getByRole('separator', { name: 'Resize Sources' });
    expect(sep.tabIndex).toBe(0);
    expect(sep.getAttribute('aria-valuenow')).toBe('280');
    expect(sep.getAttribute('aria-orientation')).toBe('vertical');
  });

  it('dragging resizes, and storage is written once, when the drag ends', () => {
    render(<Harness />);
    const sep = screen.getByTestId('sep');
    fireEvent.pointerDown(sep, { ...pointer, clientX: 280 });
    fireEvent.pointerMove(sep, { ...pointer, clientX: 330 });
    expect(screen.getByTestId('out').textContent).toBe('330');
    expect(localStorage.getItem('studykit.pane.test.pane')).toBeNull();
    fireEvent.pointerMove(sep, { ...pointer, clientX: 360 });
    fireEvent.pointerUp(sep, { ...pointer, clientX: 360 });
    expect(JSON.parse(localStorage.getItem('studykit.pane.test.pane')!)).toEqual({ w: 360, c: false });
  });

  it('dragging to the edge collapses; dragging back out opens it', () => {
    render(<Harness />);
    const sep = screen.getByTestId('sep');
    fireEvent.pointerDown(sep, { ...pointer, clientX: 280 });
    // On the way it passes the narrowest width; collapsing still keeps the width from before the drag.
    fireEvent.pointerMove(sep, { ...pointer, clientX: 170 });
    fireEvent.pointerMove(sep, { ...pointer, clientX: 20 });
    fireEvent.pointerUp(sep, { ...pointer, clientX: 20 });
    expect(screen.getByTestId('out').textContent).toBe('280 collapsed');
    expect(sep.getAttribute('aria-valuetext')).toBe('Sources hidden');

    fireEvent.pointerDown(sep, { ...pointer, clientX: 0 });
    fireEvent.pointerMove(sep, { ...pointer, clientX: 220 });
    fireEvent.pointerUp(sep, { ...pointer, clientX: 220 });
    expect(screen.getByTestId('out').textContent).toBe('220');
  });

  it('keyboard: arrows resize, Home/End go to the limits, Enter hides and shows; double-click resets', () => {
    render(<Harness />);
    const sep = screen.getByTestId('sep');
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(screen.getByTestId('out').textContent).toBe('296');
    fireEvent.keyDown(sep, { key: 'ArrowLeft', shiftKey: true });
    expect(screen.getByTestId('out').textContent).toBe('232');
    fireEvent.keyDown(sep, { key: 'End' });
    expect(screen.getByTestId('out').textContent).toBe('460');
    fireEvent.keyDown(sep, { key: 'Enter' });
    expect(screen.getByTestId('out').textContent).toBe('460 collapsed');
    fireEvent.keyDown(sep, { key: 'Enter' });
    expect(screen.getByTestId('out').textContent).toBe('460');
    fireEvent.doubleClick(sep);
    expect(screen.getByTestId('out').textContent).toBe('280');
    expect(JSON.parse(localStorage.getItem('studykit.pane.test.pane')!)).toEqual({ w: 280, c: false });
  });

  it('a pane on the right grows when its bar is dragged left', () => {
    function Right() {
      const [layout, setLayout] = usePaneLayout(SPEC);
      return (
        <>
          <PaneSeparator spec={SPEC} layout={layout} onLayout={setLayout} paneSide="right" name="Chat" testId="sep" />
          <output data-testid="out">{layout.width}</output>
        </>
      );
    }
    render(<Right />);
    const sep = screen.getByTestId('sep');
    fireEvent.pointerDown(sep, { ...pointer, clientX: 700 });
    fireEvent.pointerMove(sep, { ...pointer, clientX: 650 });
    fireEvent.pointerUp(sep, { ...pointer, clientX: 650 });
    expect(screen.getByTestId('out').textContent).toBe('330');
    fireEvent.keyDown(sep, { key: 'ArrowLeft' });
    expect(screen.getByTestId('out').textContent).toBe('346');
  });

  it('a bar taken away mid-drag still saves where the drag got to', () => {
    const changes: [number, boolean][] = [];
    const view = render(
      <PaneSeparator spec={SPEC} layout={{ width: 280, collapsed: false }} onLayout={(l, commit) => changes.push([l.width, commit])} paneSide="left" name="Sources" testId="sep" />,
    );
    const sep = screen.getByTestId('sep');
    fireEvent.pointerDown(sep, { ...pointer, clientX: 280 });
    fireEvent.pointerMove(sep, { ...pointer, clientX: 320 });
    view.unmount();
    expect(changes).toEqual([[320, false], [320, true]]);
  });

  it('remembers the layout across a reopen', () => {
    const first = render(<Harness />);
    fireEvent.keyDown(screen.getByTestId('sep'), { key: 'Home' });
    first.unmount();
    render(<Harness />);
    expect(screen.getByTestId('out').textContent).toBe('160');
  });
});
