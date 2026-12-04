/**
 * A colour variable that is not defined makes the property invalid, so the
 * colour silently disappears (an error message in the text colour, a
 * "contradicts" line with no colour at all). Every `var(--color-…)` without
 * a fallback must be defined by the design system (`liquid-glass.css`).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(css|tsx?)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe('colour variables', () => {
  it('every var(--color-…) without a fallback is defined by the design system', () => {
    const defined = new Set(
      [...readFileSync(resolve(SRC, 'styles/liquid-glass.css'), 'utf8').matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    const missing: string[] = [];
    for (const path of files(SRC)) {
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/var\((--color-[a-z0-9-]+)\s*\)/g)) {
        if (!defined.has(m[1]!)) missing.push(`${relative(SRC, path)}: ${m[1]}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});
