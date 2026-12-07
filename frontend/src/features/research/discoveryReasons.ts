/**
 * The notes under a search result ("Cited 412 times", "Published in
 * 2023") are written by the search provider in English and kept with
 * the candidate. They are shown in the interface language by reading
 * back the provider's known wordings; anything else is shown as kept.
 */

import type { MessageKey, MessageVars, Translate } from '../../shared/i18n';

const NOTES: readonly (readonly [RegExp, MessageKey, (m: RegExpExecArray) => MessageVars])[] = [
  [/^Title match: "([\s\S]*)…"$/, 'disc.note.title', (m) => ({ title: m[1]! })],
  [/^DOI: (\S+)$/, 'disc.note.doi', (m) => ({ doi: m[1]! })],
  [/^Open Access PDF available$/, 'disc.note.openAccess', () => ({})],
  [/^Cited (\d+) times$/, 'disc.note.cited', (m) => ({ count: Number(m[1]) })],
  [/^Published in (\d{4})$/, 'disc.note.year', (m) => ({ year: m[1]! })],
  [/^You listed this paper as a seed$/, 'disc.note.seed', () => ({})],
];

export function reasonNoteText(note: string, t: Translate): string {
  for (const [pattern, key, vars] of NOTES) {
    const m = pattern.exec(note);
    if (m) return t(key, vars(m));
  }
  return note;
}
