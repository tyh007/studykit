/**
 * Matching for the board's ⌘K palette (plan §6 "find anything"). Pure:
 * the palette and its tests share it.
 *
 * Every word typed must appear somewhere in an entry (its label, detail
 * or keywords), in any order, ignoring case and accents. Chinese and
 * other scripts without spaces match as substrings. Entries whose label
 * starts with the query come first, then those whose label contains it,
 * then the rest; ties keep their given order.
 */

export type PaletteGroup = 'cards' | 'groups' | 'sources' | 'excerpts' | 'points' | 'writing' | 'commands' | 'places';

/**
 * Group order in the results. With no query, commands come first, then
 * the project's other pages ("Go to"), then the board's groups to jump to.
 */
export const RESULT_ORDER: readonly PaletteGroup[] = ['cards', 'groups', 'sources', 'excerpts', 'points', 'writing', 'commands', 'places'];
export const EMPTY_QUERY_ORDER: readonly PaletteGroup[] = ['commands', 'places', 'groups', 'cards'];

/** At most this many per group, so one long group never hides the others. */
export const PER_GROUP_LIMIT = 8;
/** The project's pages are always listed in full: this is where people find them. */
const UNCAPPED: ReadonlySet<PaletteGroup> = new Set(['places']);

export interface PaletteEntry {
  readonly id: string;
  readonly group: PaletteGroup;
  readonly label: string;
  readonly detail?: string;
  /** Extra words it can be found by (not shown). */
  readonly keywords?: string;
}

export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function words(query: string): string[] {
  const q = normalise(query);
  return q ? q.split(' ') : [];
}

/**
 * The entries to show for `query`, grouped and ranked. `limit` caps each
 * group (Infinity to keep all).
 */
export function searchPalette<T extends PaletteEntry>(entries: readonly T[], query: string, limit = PER_GROUP_LIMIT): T[] {
  const terms = words(query);
  const order = terms.length === 0 ? EMPTY_QUERY_ORDER : RESULT_ORDER;
  const byGroup = new Map<PaletteGroup, { entry: T; rank: number; at: number }[]>();

  entries.forEach((entry, at) => {
    if (!order.includes(entry.group)) return;
    let rank = 0;
    if (terms.length > 0) {
      const label = normalise(entry.label);
      const haystack = `${label} ${normalise(entry.detail ?? '')} ${normalise(entry.keywords ?? '')}`;
      if (!terms.every((term) => haystack.includes(term))) return;
      const whole = terms.join(' ');
      rank = label.startsWith(whole) ? 0 : label.includes(whole) ? 1 : 2;
    }
    const list = byGroup.get(entry.group) ?? [];
    list.push({ entry, rank, at });
    byGroup.set(entry.group, list);
  });

  const out: T[] = [];
  for (const group of order) {
    const list = byGroup.get(group);
    if (!list) continue;
    list.sort((a, b) => a.rank - b.rank || a.at - b.at);
    for (const { entry } of list.slice(0, UNCAPPED.has(group) ? Infinity : limit)) out.push(entry);
  }
  return out;
}
