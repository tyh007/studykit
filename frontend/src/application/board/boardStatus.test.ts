import { describe, expect, it } from 'vitest';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { addFreeCard } from './boardUseCases';
import { buildBoardStatusMessages, readBoardStatus } from './boardStatus';

const P = projectContainer(null, 'p-status');

describe('the board status (AI agent plan §3)', () => {
  it('describes only, follows the person’s rules, and links each line to its cards', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const deps = { repository, actor: userActor('u-me') };
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'Naps help memory' });
    await addFreeCard(deps, P, { x: 300, y: 0, text: 'Naps do not help memory' });
    const state = await repository.load(P);

    const { messages } = buildBoardStatusMessages(state, () => null, 'u-me', { rules: ['List each PDF’s main points'], language: 'English' });
    expect(messages[0]!.content).toMatch(/Describe only\. Never advise/);
    expect(messages[0]!.content).toContain('- List each PDF’s main points');
    expect(messages[1]!.content).toContain('[c1] card by the person asking at (0, 0): Naps help memory');

    const router: ProviderRouter = {
      probe: async () => ({ aiAvailable: true, providerName: 'cloud' }),
      chat: async () => ({
        content: '```json\n{"items": [{"text": "Two cards say opposite things: c1 and c2.", "cards": ["c1", "c2"]}, {"text": "", "cards": []}, {"text": "No card has a source.", "cards": ["c9"]}]}\n```',
        provider: 'cloud',
        usage: { input: 400, output: 40 },
      }),
    };
    const reading = await readBoardStatus(router, state, () => null, 'u-me');
    expect(reading.tokens).toBe(440);
    expect(reading.revision).toBe(state.revision);
    expect(reading.items).toHaveLength(2);
    // Tags the model wrote anyway are replaced by the cards' words.
    expect(reading.items[0]!.text).toBe('Two cards say opposite things: “Naps help memory” and “Naps do not help memory”.');
    expect(reading.items[0]!.refs.map((r) => r.kind)).toEqual(['free', 'free']);
    expect(reading.items[1]!.refs).toEqual([]);
  });
});
