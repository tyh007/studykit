import { describe, expect, it } from 'vitest';
import { searchPalette, type PaletteEntry } from './paletteSearch';

const E = (id: string, group: PaletteEntry['group'], label: string, extra: Partial<PaletteEntry> = {}): PaletteEntry => ({ id, group, label, ...extra });

const ENTRIES: PaletteEntry[] = [
  E('c1', 'cards', 'Why does sleep help memory?'),
  E('c2', 'cards', '睡眠与记忆巩固的关系'),
  E('s1', 'sources', 'Sleep and memory consolidation', { detail: 'Walker & Stickgold · 2004', keywords: 'Walker, Matthew Stickgold, Robert' }),
  E('s2', 'sources', 'Napping in the classroom', { detail: 'Lee et al. · 2019' }),
  E('s3', 'sources', 'Memory and sleep spindles'),
  E('x1', 'excerpts', 'Sleep strengthens declarative memories', { detail: 'Walker & Stickgold · 2004, p. 3' }),
  E('k1', 'commands', 'New card'),
  E('k2', 'commands', 'Show all cards'),
];

const ids = (list: readonly PaletteEntry[]) => list.map((e) => e.id);

describe('palette search', () => {
  it('with no query lists commands, then cards', () => {
    expect(ids(searchPalette(ENTRIES, '  '))).toEqual(['k1', 'k2', 'c1', 'c2']);
  });

  it('every word must match, in any order, across label, detail and keywords', () => {
    expect(ids(searchPalette(ENTRIES, 'walker 2004'))).toEqual(['s1', 'x1']);
    expect(ids(searchPalette(ENTRIES, 'memory sleep'))).toEqual(['c1', 's1', 's3']);
    expect(ids(searchPalette(ENTRIES, 'matthew'))).toEqual(['s1']);
  });

  it('labels that start with the query come first within a group', () => {
    expect(ids(searchPalette(ENTRIES, 'memory'))).toEqual(['c1', 's3', 's1']);
  });

  it('groups come in a fixed order: cards, sources, excerpts, points, commands', () => {
    expect(ids(searchPalette(ENTRIES, 'card'))).toEqual(['k1', 'k2']);
    expect(ids(searchPalette(ENTRIES, 's')).slice(0, 2)).toEqual(['c1', 's1']);
  });

  it('ignores case and accents, and finds Chinese without spaces', () => {
    const accented = [E('a', 'sources', 'Mémoire et sommeil')];
    expect(ids(searchPalette(accented, 'MEMOIRE'))).toEqual(['a']);
    expect(ids(searchPalette(ENTRIES, '记忆'))).toEqual(['c2']);
  });

  it('caps each group so one long group cannot hide the rest', () => {
    const many = Array.from({ length: 20 }, (_, i) => E(`s${i}`, 'sources', `Sleep paper ${i}`));
    const out = searchPalette([...many, E('k', 'commands', 'Sleep settings')], 'sleep', 5);
    expect(ids(out)).toEqual(['s0', 's1', 's2', 's3', 's4', 'k']);
  });

  it('with nothing typed, every page to go to is listed, after the commands, however many commands there are', () => {
    const commands = Array.from({ length: 12 }, (_, i) => E(`c${i}`, 'commands', `Command ${i}`));
    const places = Array.from({ length: 9 }, (_, i) => E(`p${i}`, 'places', `Page ${i}`));
    const out = searchPalette([...places, ...commands], '');
    expect(ids(out).filter((id) => id.startsWith('c'))).toHaveLength(8);
    expect(ids(out).filter((id) => id.startsWith('p'))).toHaveLength(9);
    expect(ids(out).indexOf('p0')).toBeGreaterThan(ids(out).indexOf('c7'));
  });
});
