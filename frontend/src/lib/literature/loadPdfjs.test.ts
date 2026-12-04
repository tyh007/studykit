import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: vi.fn() }));

describe('loadPdfjs', () => {
  it('loads pdf.js once and sets its worker', async () => {
    const { loadPdfjs } = await import('./loadPdfjs');
    const first = await loadPdfjs();
    expect(first.GlobalWorkerOptions.workerSrc).toContain('pdf.worker');
    expect(await loadPdfjs()).toBe(first);
  });
});

/** Only the viewers (themselves loaded lazily) may import pdf.js up front. */
const ALLOWED_STATIC = new Set(['src/components/PDFViewer.tsx', 'src/features/research/reader/PdfViewer.tsx']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__fixtures__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('pdf.js stays out of the entry bundle', () => {
  it('no other module imports pdf.js statically (use loadPdfjs)', () => {
    const root = resolve(__dirname, '../../..');
    const offenders = sourceFiles(resolve(root, 'src'))
      .map((path) => relative(root, path))
      .filter((path) => !ALLOWED_STATIC.has(path))
      .filter((path) => /^\s*import\s+(?!type\b)[^;]*from\s+['"]pdfjs-dist['"]/m.test(readFileSync(resolve(root, path), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
