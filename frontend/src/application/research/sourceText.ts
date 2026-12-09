/**
 * v0.6 AI agent plan §2 ("读原文某页") — the text of a source's pages,
 * for the AI to read. It opens the same file the reader shows (the local
 * PDF first, then the account's copy) and takes the text pdf.js finds;
 * a scanned page without a text layer comes back empty.
 *
 * Read-only. The last few files opened stay open for a moment, so a task
 * reading several pages does not open the file each time.
 */

import { getAuthToken } from '../dataApi';
import type { SourceAssetBridge } from '../assets/sourceAssetBridge';
import { loadPdfjs } from '../../lib/literature/loadPdfjs';
import type { LiteraturePDFSource } from '../../features/research/reader/PdfViewer';
import type { ResearchRepository } from './researchRepository';
import { resolveWorkReaderSource } from './workReaderSource';

/** At most this many pages in one read. */
export const MAX_PAGES_PER_READ = 3;

export interface SourcePages {
  readonly title: string;
  readonly total: number;
  readonly pages: readonly { readonly page: number; readonly text: string }[];
}

/** An open file: how many pages, and one page's text (1-based). */
export interface OpenPdf {
  readonly numPages: number;
  pageText(page: number): Promise<string>;
}

export type PdfOpener = (source: LiteraturePDFSource) => Promise<OpenPdf>;

export class SourceTextError extends Error {}

async function openWithPdfjs(source: LiteraturePDFSource): Promise<OpenPdf> {
  const pdfjs = await loadPdfjs();
  let task;
  if (source.kind === 'remote') {
    const env = typeof window !== 'undefined' ? (window as unknown as { __ENV?: { VITE_API_URL?: string } }).__ENV : undefined;
    const apiBase = env?.VITE_API_URL ?? (import.meta.env.VITE_API_URL as string | undefined) ?? '';
    const token = getAuthToken();
    task = pdfjs.getDocument({ url: `${apiBase}/api/literature/papers/${source.paperId}/download`, httpHeaders: token ? { Authorization: `Bearer ${token}` } : {} });
  } else if (source.kind === 'local-url') {
    task = pdfjs.getDocument({ url: source.url });
  } else {
    task = pdfjs.getDocument({ data: new Uint8Array(await source.blob.arrayBuffer()) });
  }
  const doc = await task.promise;
  return {
    numPages: doc.numPages,
    pageText: async (n) => {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      return content.items
        .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ''}` : ''))
        .join('')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    },
  };
}

const KEEP = 3;
const open = new Map<string, Promise<OpenPdf>>();

/**
 * Read `count` pages of a source from `from` (1-based; clamped to the
 * file). Throws SourceTextError, in words the model can act on, when the
 * source has no file to read.
 */
export async function readSourcePages(
  deps: { readonly repository: ResearchRepository; readonly sourceAssets?: Pick<SourceAssetBridge, 'getBlob'>; readonly opener?: PdfOpener },
  workId: string,
  from: number,
  count = 1,
): Promise<SourcePages> {
  const work = await deps.repository.getWork(workId);
  if (!work) throw new SourceTextError('That source is not in the project.');
  const key = `${work.id}:${work.assetIds.join(',')}`;
  let pdf = open.get(key);
  if (!pdf) {
    pdf = (async () => {
      const resolved = await resolveWorkReaderSource(deps.repository, work, deps.sourceAssets);
      if (resolved.kind === 'error') throw new SourceTextError('This source has no file attached to read; only its title and excerpts are known.');
      return (deps.opener ?? openWithPdfjs)(resolved.source);
    })();
    open.set(key, pdf);
    pdf.catch(() => open.delete(key));
    while (open.size > KEEP) open.delete(open.keys().next().value!);
  }
  const doc = await pdf;
  const first = Math.min(Math.max(1, Math.round(from) || 1), doc.numPages);
  const last = Math.min(doc.numPages, first + Math.max(1, Math.min(MAX_PAGES_PER_READ, Math.round(count) || 1)) - 1);
  const pages: { page: number; text: string }[] = [];
  for (let n = first; n <= last; n++) pages.push({ page: n, text: await doc.pageText(n) });
  return { title: work.title, total: doc.numPages, pages };
}

/** For tests: forget the files kept open. */
export function forgetOpenSources(): void {
  open.clear();
}
