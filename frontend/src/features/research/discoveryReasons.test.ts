import { describe, expect, it } from 'vitest';
import { getTranslator, loadLocale } from '../../shared/i18n';
import { REASON_CHIPS } from '../../domain/research';
import { reasonNoteText } from './discoveryReasons';

describe('search result reasons in the interface language', () => {
  it('reads back the provider’s notes; anything else is shown as kept', async () => {
    await loadLocale('zh-CN');
    const zh = getTranslator('zh-CN').t;
    const en = getTranslator('en-GB').t;
    expect(reasonNoteText('Title match: "Sleep and memory consolidation in st…"', zh)).toBe('题目相符：“Sleep and memory consolidation in st…”');
    expect(reasonNoteText('DOI: 10.1000/xyz', zh)).toBe('DOI：10.1000/xyz');
    expect(reasonNoteText('Open Access PDF available', zh)).toBe('有开放获取的 PDF');
    expect(reasonNoteText('Cited 412 times', zh)).toBe('被引用 412 次');
    expect(reasonNoteText('Published in 2023', zh)).toBe('发表于 2023 年');
    expect(reasonNoteText('You listed this paper as a seed', zh)).toBe('这是你列出的起点文献');
    expect(reasonNoteText('matches the construct "sleep"', zh)).toBe('matches the construct "sleep"');
    for (const note of ['Cited 412 times', 'Published in 2023', 'DOI: 10.1000/xyz', 'Open Access PDF available']) {
      expect(reasonNoteText(note, en)).toBe(note);
    }
    for (const chip of REASON_CHIPS) expect(zh(`disc.chip.${chip}`)).not.toBe(`disc.chip.${chip}`);
  });
});
