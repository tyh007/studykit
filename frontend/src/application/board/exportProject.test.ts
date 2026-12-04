import { describe, expect, it } from 'vitest';
import { addFreeCard, type BoardDeps } from './boardUseCases';
import { postMessage, saveSkill } from '../conversation/conversationUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { EXPORT_FORMAT, EXPORT_VERSION, exportFileName, exportProject } from './exportProject';

const P = projectContainer(null, 'p1');

describe('exporting a project', () => {
  it('is versioned, holds board and conversation, gives skills as plain text and leaves out others’ private cards', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    let n = 0;
    const me: BoardDeps = { repository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}` };
    const li: BoardDeps = { ...me, actor: userActor('u-li') };
    await addFreeCard(me, P, { text: 'mine', x: 0, y: 0 });
    await addFreeCard(li, P, { text: 'li private', x: 0, y: 0, visibility: 'private' });
    await postMessage(me, P, { body: 'hello' });
    await saveSkill(me, P, { name: 'Power check', summary: 'Asks about n', instructions: 'Ask about n and power.', origin: 'own' });

    const data = await exportProject({ board: repository, container: P, userId: 'u-me', now: () => '2026-12-04T10:00:00.000Z' });
    expect(data).toMatchObject({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedBy: 'u-me', research: null });
    const text = JSON.stringify(data);
    expect(text).toContain('mine');
    expect(text).not.toContain('li private');
    expect((data.conversation.messages as unknown[]).length).toBe(1);
    expect((data.skills[0] as { text: string }).text).toContain('Ask about n and power.');
    expect(JSON.parse(text)).toEqual(data);
  });

  it('names the file after the project and the date', () => {
    expect(exportFileName('睡眠 与 记忆!', '2026-12-04T10:00:00.000Z')).toBe('睡眠-与-记忆-2026-12-04.studykit.json');
  });
});
