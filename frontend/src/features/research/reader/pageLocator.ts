/**
 * Where an excerpt came from in a PDF: shared by the full reader and
 * the reader inside a board card, so both save excerpts the same way.
 */

import { hashQuote, type ResearchSourceLocator } from '../../../domain/research';
import type { PageRect } from './highlightGeometry';

/** Longest excerpt kept from a selection. Longer selections are cut, and the user is told. */
export const MAX_EXCERPT_CHARS = 2000;

export function buildPageLocator(
  workId: string,
  assetId: string | undefined,
  pageNumber: number,
  excerpt: string,
  rects?: readonly PageRect[],
): ResearchSourceLocator {
  return {
    kind: 'paper-page',
    workId,
    ...(assetId ? { assetId } : {}),
    pageNumber,
    quoteHash: hashQuote(excerpt),
    // Where on the page, as fractions of it, so the excerpt can be drawn back.
    ...(rects && rects.length > 0 ? { rects } : {}),
    capturedAt: new Date().toISOString(),
  };
}

