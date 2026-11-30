/**
 * v0.5 P7b — excerpts drawn back onto their page.
 *
 * Where an excerpt sits on the page comes from one of two places:
 *
 *   1. the rectangles saved when it was captured in the reader
 *      (`locator.rects`, as fractions of the page so they hold at any
 *      zoom), or
 *   2. for excerpts with no saved position (captured before P7b, or
 *      brought in from the old literature hub), a word-for-word search
 *      of the quote in the page's selectable text.
 *
 * An excerpt found by neither is listed beside the page, not guessed at.
 * Pure helpers here; the DOM search is kept to `findQuoteRange`.
 */

import type { Evidence } from '../../../domain/research';

/** A rectangle as fractions (0..1) of the page's width and height. */
export interface PageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface BoxLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const round = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * Turn the client rectangles of a selection into page fractions. Empty
 * rectangles are dropped and rectangles on the same line are merged, so
 * a line selected word by word is one highlight, not twenty.
 */
export function toPageRects(rects: Iterable<BoxLike>, page: BoxLike): PageRect[] {
  if (page.width <= 0 || page.height <= 0) return [];
  const boxes = [...rects]
    .filter((r) => r.width > 0.5 && r.height > 0.5)
    .map((r) => ({ left: r.left - page.left, top: r.top - page.top, right: r.left - page.left + r.width, bottom: r.top - page.top + r.height }))
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const b of boxes) {
    const last = lines[lines.length - 1];
    const sameLine = last && Math.abs(last.top - b.top) < Math.min(last.bottom - last.top, b.bottom - b.top) / 2;
    if (last && sameLine) {
      last.left = Math.min(last.left, b.left);
      last.right = Math.max(last.right, b.right);
      last.top = Math.min(last.top, b.top);
      last.bottom = Math.max(last.bottom, b.bottom);
    } else {
      lines.push({ ...b });
    }
  }
  return lines
    .map((l) => {
      const x = clamp01(l.left / page.width);
      const y = clamp01(l.top / page.height);
      return { x: round(x), y: round(y), width: round(clamp01(l.right / page.width) - x), height: round(clamp01(l.bottom / page.height) - y) };
    })
    .filter((r) => r.width > 0 && r.height > 0)
    .slice(0, 60);
}

/** Saved rectangles that are page fractions (older anchors may not be). */
export function savedPageRects(evidence: Evidence): PageRect[] | null {
  const rects = evidence.locator.rects;
  if (!rects || rects.length === 0) return null;
  const ok = rects.every((r) => r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 && r.x + r.width <= 1.001 && r.y + r.height <= 1.001);
  return ok ? rects.map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })) : null;
}

/** The project's excerpts from this page of this source, rejected ones left out. */
export function excerptsOnPage(evidence: readonly Evidence[], workId: string, pageNumber: number): Evidence[] {
  return evidence.filter(
    (e) => e.workId === workId && e.locator.pageNumber === pageNumber && e.status !== 'rejected' && e.exactQuote.trim().length > 0,
  );
}

const isSpace = (c: string): boolean => /\s/.test(c);
const fold = (c: string): string => {
  const l = c.toLowerCase();
  return l === '’' || l === '‘' ? "'" : l === '“' || l === '”' ? '"' : l === '‐' || l === '‑' ? '-' : l;
};

/**
 * Find `quote` in `text`, ignoring case and differences in white space
 * (PDF text breaks lines and words unpredictably). Returns offsets into
 * `text`, or null when the quote isn't there word for word.
 */
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  // Squash the page text and remember where each kept character came from.
  let squashed = '';
  const origin: number[] = [];
  let pendingSpace = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (isSpace(c)) {
      pendingSpace = squashed.length > 0;
      continue;
    }
    if (pendingSpace) {
      squashed += ' ';
      origin.push(i);
      pendingSpace = false;
    }
    squashed += fold(c);
    origin.push(i);
  }
  const q = [...quote.trim()].map((c) => (isSpace(c) ? ' ' : fold(c))).join('').replace(/ +/g, ' ');
  if (q.length < 4) return null;
  let at = squashed.indexOf(q);
  // Hyphenation and soft line breaks: try again with the spaces gone.
  if (at < 0) {
    const bare = squashed.replace(/ /g, '');
    const bq = q.replace(/ /g, '');
    const idx = bare.indexOf(bq);
    if (idx < 0) return null;
    const keep = origin.filter((_, k) => squashed[k] !== ' ');
    return { start: keep[idx]!, end: keep[idx + bq.length - 1]! + 1 };
  }
  return { start: origin[at]!, end: origin[at + q.length - 1]! + 1 };
}

/** A DOM range over the quote inside the page's text layer, or null. */
export function findQuoteRange(textLayer: HTMLElement, quote: string): Range | null {
  const doc = textLayer.ownerDocument;
  const textNodes: Text[] = [];
  const collect = (node: Node): void => {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) textNodes.push(c as Text);
      else collect(c);
    }
  };
  collect(textLayer);
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  for (const t of textNodes) {
    nodes.push(t);
    starts.push(text.length);
    // pdf.js puts each run in its own span; runs are separate words.
    text += t.data + ' ';
  }
  const hit = locateQuote(text, quote);
  if (!hit) return null;
  const at = (offset: number): { node: Text; offset: number } => {
    let k = 0;
    while (k + 1 < nodes.length && starts[k + 1]! <= offset) k += 1;
    return { node: nodes[k]!, offset: Math.min(offset - starts[k]!, nodes[k]!.data.length) };
  };
  const s = at(hit.start);
  const e = at(hit.end - 1);
  const range = doc.createRange();
  range.setStart(s.node, s.offset);
  range.setEnd(e.node, Math.min(e.offset + 1, e.node.data.length));
  return range;
}
