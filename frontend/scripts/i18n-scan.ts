/**
 * List hard-coded interface text, using the same check as
 * `src/shared/i18n/no-hardcoded-text.test.ts`.
 *
 *   npm run i18n:scan                  every interface file not yet in MIGRATED, with counts
 *   npm run i18n:scan -- src/App.tsx   each flagged line in the given files
 *
 * Exit code 1 when a given file still has hard-coded text, so it can gate
 * adding the file to MIGRATED.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MIGRATED, findHardcodedText } from '../src/shared/i18n/tooling/hardcodedText';

const root = resolve(__dirname, '..');
const files = process.argv.slice(2).filter((a) => a !== '--');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === '__test-helpers__' ? [] : walk(full);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [full] : [];
  });
}

if (files.length === 0) {
  const migrated = new Set<string>(MIGRATED);
  const rows = ['src/features', 'src/app', 'src/components', 'src/App.tsx']
    .flatMap((p) => (p.endsWith('.tsx') ? [resolve(root, p)] : walk(resolve(root, p))))
    .map((full) => relative(root, full))
    .filter((path) => !migrated.has(path))
    .map((path) => ({ path, count: findHardcodedText(path, readFileSync(resolve(root, path), 'utf8')).length }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
  for (const row of rows) console.log(`${String(row.count).padStart(4)}  ${row.path}`);
  console.log(rows.length === 0 ? 'No hard-coded text outside MIGRATED.' : `${rows.length} files not in MIGRATED still have hard-coded text.`);
} else {
  let total = 0;
  for (const path of files) {
    const problems = findHardcodedText(path, readFileSync(resolve(root, path), 'utf8'));
    total += problems.length;
    for (const p of problems) console.log(`${path}:${p.line} ${p.what}: ${JSON.stringify(p.text)}`);
  }
  if (total > 0) process.exitCode = 1;
  else console.log('Clean.');
}
