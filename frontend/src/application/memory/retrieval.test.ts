import { beforeEach, describe, expect, it } from 'vitest';
import type { MemoryItem } from '../../domain/conversation';
import { plainText, readText } from '../../domain/text';
import { buildAskMessages } from '../conversation/askAi';
import { markNotRelevant, readMemoryUse, recordMemoryUse, resetMemoryUseCache } from './memoryUse';
import { activation, estimateTokens, isLongUnused, pieces, relevance, selectMemories } from './retrieval';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;

function memory(id: string, text: string, more: Partial<MemoryItem> = {}): MemoryItem {
  return {
    id,
    content: plainText(text),
    layer: 'team',
    status: 'active',
    sources: [{ type: 'message', id: 'x' }],
    createdAt: new Date(NOW - 5 * DAY).toISOString(),
    ...more,
  } as unknown as MemoryItem;
}

/** About 40 tokens of filler, so a few dozen memories go over the 2,000 budget. */
const filler = (n: number) => `第${n}条备注：这是一条和问题没有关系的普通约定，内容是关于别的事情的说明文字，写得比较长一些。`;

beforeEach(() => {
  localStorage.clear();
  resetMemoryUseCache();
});

describe('which memories the AI is given (memory P1)', () => {
  it('within the budget: all of them, pinned first, then anchors, then organised ones', () => {
    const list = [
      memory('org', '整理出来的', { standing: 'organized', tidyRunId: 't', check: { passed: true, by: 'rule', at: '2026-12-01' } }),
      memory('mine', '我的', { layer: 'personal' }),
      memory('team', '项目的'),
      memory('pin', '钉住的', { pinned: true, layer: 'personal' }),
    ];
    expect(selectMemories(list, { query: 'x', now: NOW }).chosen.map((m) => m.id)).toEqual(['pin', 'team', 'mine', 'org']);
  });

  it('over the budget: pinned always, then what the question is about, before memories it does not touch', () => {
    const many = Array.from({ length: 80 }, (_, i) => memory(`f${i}`, filler(i)));
    const list = [...many, memory('screen', '筛选只纳入 2015 年以后的文献'), memory('pin', '引用格式用 APA 第 7 版', { pinned: true })];
    const { chosen, overBudget } = selectMemories(list, { query: '@AI 筛选标准是什么？2015 年以前的文献要不要？', now: NOW, random: () => 0.99 });
    expect(overBudget).toBe(true);
    expect(chosen[0]!.id).toBe('pin');
    expect(chosen.map((m) => m.id)).toContain('screen');
    expect(chosen.length).toBeLessThan(list.length);
    expect(chosen.reduce((n, m) => n + estimateTokens(readText(m.content)), 0)).toBeLessThanOrEqual(2_000 + 200);
  });

  it('"not relevant" ranks a memory lower; use keeps one from sinking', () => {
    const userId = 'u-me';
    recordMemoryUse(userId, ['a', 'b'], ['a'], NOW - 2 * DAY);
    recordMemoryUse(userId, ['a'], [], NOW - 2 * DAY + 60_000); // same sitting: counted once
    markNotRelevant(userId, 'b');
    const use = readMemoryUse(userId);
    expect(use.get('a')).toMatchObject({ uses: [NOW - 2 * DAY], cited: 1 });
    expect(use.get('b')?.notRelevant).toBe(1);

    const old = memory('old', 'x', { createdAt: new Date(NOW - 400 * DAY).toISOString(), standing: 'organized' });
    expect(isLongUnused(old, undefined, NOW)).toBe(true);
    expect(isLongUnused(old, { uses: [NOW - DAY], cited: 0, notRelevant: 0 }, NOW)).toBe(false);
    expect(activation(old, { uses: [NOW - DAY], cited: 0, notRelevant: 0 }, NOW)).toBeGreaterThan(activation(old, undefined, NOW));
  });

  it('pieces: Chinese in two-character pieces, other text in words', () => {
    expect([...pieces('筛选标准 APA 7th')]).toEqual(['筛选', '选标', '标准', 'apa', '7th']);
    expect(relevance(pieces('筛选标准'), pieces('我们的筛选标准'))).toBeGreaterThan(0.5);
    expect(relevance(pieces('筛选标准'), pieces('图表格式'))).toBe(0);
  });

  it('organised memories go in a section of their own that gives way to people\'s words; past "look again" is said', () => {
    const memories = [
      memory('a', 'Only studies from 2015 on'),
      memory('o', 'Charts use APA 7', { standing: 'organized', tidyRunId: 't', recheckAfter: '2026-11-01T00:00:00Z' }),
    ];
    const question = { id: 'q', body: plainText('@AI ok?'), createdBy: { kind: 'user', userId: 'u' } } as never;
    const { messages, shown } = buildAskMessages({ question, history: [], cards: [], memories, now: NOW });
    const system = messages[0]!.content;
    expect(shown.map((m) => m.id)).toEqual(['a', 'o']);
    expect(system).toMatch(/project asked you to remember:\n\[k1\] Only studies from 2015 on/);
    expect(system).toMatch(/Organised automatically[^\n]*lists above are right\):\n\[k2\] Charts use APA 7 \(may be out of date: not confirmed since 2026-11-01\)/);
  });
});
