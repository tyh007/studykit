import { describe, expect, it } from 'vitest';
import { excerptsOnPage, findQuoteRange, locateQuote, savedPageRects, toPageRects } from './highlightGeometry';
import { makeEvidence, makeResearchLocator } from '../../../domain/__fixtures__/domain-fixtures';

describe('toPageRects', () => {
  const page = { left: 100, top: 50, width: 600, height: 800 };
  it('turns client rectangles into page fractions and merges one line', () => {
    const rects = toPageRects(
      [
        { left: 160, top: 130, width: 60, height: 16 },
        { left: 222, top: 131, width: 80, height: 15 },
        { left: 160, top: 150, width: 120, height: 16 },
        { left: 400, top: 400, width: 0, height: 0 },
      ],
      page,
    );
    expect(rects).toEqual([
      { x: 0.1, y: 0.1, width: 0.2367, height: 0.02 },
      { x: 0.1, y: 0.125, width: 0.2, height: 0.02 },
    ]);
  });
  it('gives nothing for a page with no size', () => {
    expect(toPageRects([{ left: 1, top: 1, width: 5, height: 5 }], { left: 0, top: 0, width: 0, height: 0 })).toEqual([]);
  });
});

describe('locateQuote', () => {
  it('ignores case, white space and curly quotes', () => {
    const text = 'Sleep after   learning\nstrengthens  “declarative” memory.';
    const hit = locateQuote(text, 'learning strengthens "declarative"');
    expect(hit && text.slice(hit.start, hit.end)).toBe('learning\nstrengthens  “declarative”');
  });
  it('finds a quote broken across a hyphenated line', () => {
    const text = 'the consoli dation of memory';
    const hit = locateQuote(text, 'consolidation of');
    expect(hit && text.slice(hit.start, hit.end)).toBe('consoli dation of');
  });
  it('says so when the quote is not on the page', () => {
    expect(locateQuote('Nothing here.', 'Recall improved')).toBeNull();
  });
});

describe('findQuoteRange', () => {
  it('spans the text runs of a pdf.js text layer', () => {
    const layer = document.createElement('div');
    layer.innerHTML = '<span>Recall improved</span><span>after sleep in</span><span>young adults.</span>';
    const range = findQuoteRange(layer, 'improved after sleep');
    expect(range?.toString()).toBe('improvedafter sleep');
    expect(range?.startContainer.textContent).toBe('Recall improved');
    expect(range?.endContainer.textContent).toBe('after sleep in');
  });
});

describe('which excerpts belong on a page', () => {
  it('this source, this page, not rejected; saved rectangles only if they are page fractions', () => {
    const at = (page: number, over = {}) =>
      makeEvidence({ workId: 'w-1', exactQuote: 'q', locator: makeResearchLocator({ workId: 'w-1', pageNumber: page }), ...over });
    const a = at(3, { id: 'a' });
    const b = at(3, { id: 'b', status: 'rejected' });
    const c = at(4, { id: 'c' });
    expect(excerptsOnPage([a, b, c], 'w-1', 3).map((e) => e.id)).toEqual(['a']);
    expect(savedPageRects(at(3, { locator: makeResearchLocator({ workId: 'w-1', pageNumber: 3, rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.02 }] }) }))).toHaveLength(1);
    expect(savedPageRects(at(3, { locator: makeResearchLocator({ workId: 'w-1', pageNumber: 3, rects: [{ x: 120, y: 300, width: 80, height: 14 }] }) }))).toBeNull();
  });
});
