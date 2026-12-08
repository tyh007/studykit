import { describe, expect, it } from 'vitest';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import { itemIdFor } from '../../domain/board';
import { readText } from '../../domain/text';
import { placeObject, type BoardDeps } from '../board/boardUseCases';
import { ensureNotes, pageAtLine, questionsInNotes, saveNotes, tagNewParagraph } from './courseNotes';

const C = projectContainer(null, 'course-1');

function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}` };
  return { repository, deps };
}

describe('notes beside the slides (S2)', () => {
  it('a new paragraph written at another page starts with its page; the same page adds nothing', () => {
    expect(tagNewParagraph('', 'W', 1, 3)).toEqual({ text: '[p.3] W', caret: 7 });
    const one = '[p.3] Working memory';
    expect(tagNewParagraph(`${one}\n`, `${one}\nC`, one.length + 2, 3)).toBeNull();
    expect(tagNewParagraph(`${one}\n`, `${one}\nC`, one.length + 2, 5)).toEqual({ text: `${one}\n[p.5] C`, caret: one.length + 8 });
    // Typing inside a line that already had words: nothing.
    expect(tagNewParagraph('ab', 'abc', 3, 9)).toBeNull();
    expect(pageAtLine(['[p.2] a', 'b', '[p.4] c', 'd'], 3)).toBe(4);
  });

  it('finds the questions, with the page they were written at', () => {
    const text = '[p.2] Capacity is about 4 items. Why not 7?\n- Is rehearsal the same as chunking？\n[p.5] Note.\nWhy not 7?';
    expect(questionsInNotes(text)).toEqual([
      { text: 'Why not 7?', page: 2, line: 0 },
      { text: 'Is rehearsal the same as chunking？', page: 2, line: 1 },
    ]);
  });

  it('notes open beside the slides; each question becomes a card once, with where it was asked', async () => {
    const { repository, deps } = setup();
    const slides = await placeObject(deps, C, knowledgeRef('w-1', 'source'), { x: 100, y: 50, w: 300, h: 220 });
    const notes = await ensureNotes(deps, C, 'w-1', slides.id);
    expect(await ensureNotes(deps, C, 'w-1', slides.id)).toMatchObject({ id: notes.id });
    let state = await repository.load(C);
    const notesItem = state.items.find((i) => i.id === itemIdFor(C, freeRef(notes.id)))!;
    expect(notesItem.x).toBe(100 + 300 + 40);

    // Still typing that line: not yet.
    expect(await saveNotes(deps, C, notes.id, '[p.3] What is the span?', { writingLine: 0 })).toEqual([]);
    const made = await saveNotes(deps, C, notes.id, '[p.3] What is the span?');
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ mark: 'question', hintRole: 'question', at: { workId: 'w-1', page: 3 } });
    expect(readText(made[0]!.text)).toBe('What is the span?');

    // Saved again, or the question card edited: not made twice.
    expect(await saveNotes(deps, C, notes.id, '[p.3] What is the span? More words.')).toEqual([]);
    state = await repository.load(C);
    expect(state.freeCards.filter((c) => c.mark === 'question')).toHaveLength(1);
    expect(state.freeCards.find((c) => c.id === notes.id)!.asked).toEqual(['What is the span?']);
  });
});
