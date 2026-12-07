/**
 * Interface files that have moved to the string table must stay there:
 * no visible text written into the code, and no emoji (v0.6 plan §3.5,
 * W1 acceptance: "no hard-coded text, no emoji").
 *
 * Add a file to MIGRATED (in ./tooling/hardcodedText.ts) once its strings
 * go through `t()`. `npm run i18n:scan -- <files>` lists what is left in a
 * file before it is added.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMOJI, MIGRATED, findHardcodedText } from './tooling/hardcodedText';

describe('i18n — migrated files have no hard-coded text or emoji', () => {
  for (const path of MIGRATED) {
    it(path, () => {
      const code = readFileSync(resolve(__dirname, '../../..', path), 'utf8');
      expect(findHardcodedText(path, code).map((p) => `${path}:${p.line} ${p.what}: ${JSON.stringify(p.text)}`)).toEqual([]);
    });
  }

  it('the check itself catches each kind of problem', () => {
    const sample = `
      const A = () => <p title="Hello">Plain words{ok ? 'Yes' : t('x')}<b aria-label={\`Hi \${n}\`} /></p>;
      const B = () => <i data-x={state === 'done'}>{t('key')}{n}</i>;
    `;
    expect(findHardcodedText('x.tsx', sample).map((p) => p.text)).toEqual(['Hello', 'Plain words', 'Yes', 'Hi']);
    expect(EMOJI.test('Saved ✅')).toBe(true);
    expect(EMOJI.test('Saved · ⌘K …')).toBe(false);
  });
});
