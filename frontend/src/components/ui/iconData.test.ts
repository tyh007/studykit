import { describe, expect, it } from 'vitest';
import { ICONS, ICON_NAMES, LETTERFORM_ICONS, type IconName, type IconShape } from './iconData';

/** Every straight segment and arc endpoint of a path, absolute commands only. */
function segments(d: string): { kind: 'line' | 'arc' | 'curve'; from: [number, number]; to: [number, number] }[] {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];
  const out: { kind: 'line' | 'arc' | 'curve'; from: [number, number]; to: [number, number] }[] = [];
  let i = 0;
  let cur: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++]!;
    if (cmd !== cmd.toUpperCase()) throw new Error(`relative command ${cmd} in ${d}`);
    switch (cmd) {
      case 'M': cur = [num(), num()]; start = cur; break;
      case 'L': { const to: [number, number] = [num(), num()]; out.push({ kind: 'line', from: cur, to }); cur = to; break; }
      case 'H': { const to: [number, number] = [num(), cur[1]]; out.push({ kind: 'line', from: cur, to }); cur = to; break; }
      case 'V': { const to: [number, number] = [cur[0], num()]; out.push({ kind: 'line', from: cur, to }); cur = to; break; }
      case 'A': { const rx = num(); const ry = num(); i += 3; const to: [number, number] = [num(), num()]; if (rx !== ry) throw new Error('elliptical arc'); out.push({ kind: 'arc', from: cur, to }); cur = to; break; }
      case 'C': { i += 4; const to: [number, number] = [num(), num()]; out.push({ kind: 'curve', from: cur, to }); cur = to; break; }
      case 'Z': out.push({ kind: 'line', from: cur, to: start }); cur = start; break;
      default: throw new Error(`unsupported command ${cmd} in ${d}`);
    }
  }
  return out;
}

const paths = (shapes: readonly IconShape[]) => shapes.flatMap((s) => ('p' in s ? [s.p] : []));
const inGrid = (v: number) => v >= 3 && v <= 21;

describe('Ink & Point icon set', () => {
  it.each(ICON_NAMES)('%s keeps to the rules', (name: IconName) => {
    const shapes: readonly IconShape[] = ICONS[name];
    expect(shapes.length).toBeGreaterThan(0);
    // At most one solid dot.
    expect(shapes.filter((s) => 'dot' in s).length).toBeLessThanOrEqual(1);
    for (const s of shapes) {
      if ('c' in s || 'dot' in s) {
        const [cx, cy, r] = 'c' in s ? s.c : s.dot;
        expect([cx - r, cx + r, cy - r, cy + r].every(inGrid)).toBe(true);
      }
      if ('rect' in s) {
        const [x, y, w, h] = s.rect;
        expect([x, y, x + w, y + h].every(inGrid)).toBe(true);
      }
    }
    for (const d of paths(shapes)) {
      for (const seg of segments(d)) {
        expect([...seg.from, ...seg.to].every(inGrid), `${name}: ${d} leaves the 3–21 grid`).toBe(true);
        if (LETTERFORM_ICONS.has(name)) continue;
        expect(seg.kind, `${name}: only letterforms may use Bézier curves`).not.toBe('curve');
        if (seg.kind === 'line') {
          const dx = Math.abs(seg.to[0] - seg.from[0]);
          const dy = Math.abs(seg.to[1] - seg.from[1]);
          const ok = dx < 0.02 || dy < 0.02 || Math.abs(dx - dy) < 0.06;
          expect(ok, `${name}: segment ${seg.from} → ${seg.to} is not horizontal, vertical or 45°`).toBe(true);
        }
      }
    }
  });

  it('has no fills, gradients or text in the data', () => {
    const text = JSON.stringify(ICONS);
    expect(text).not.toMatch(/fill|gradient|<text/i);
  });
});
