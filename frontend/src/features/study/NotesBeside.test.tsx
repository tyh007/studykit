/** v0.6 S2: notes beside a course's slides. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { MAX_TEXT_LENGTH, readText } from '../../domain/text';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { NotesBeside } from './NotesBeside';

const C = projectContainer(null, 'course-1');

afterEach(cleanup);

function setup(page = 3) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (p) => `${p}_${++n}` };
  const onPage = vi.fn();
  const view = render(<NotesBeside deps={deps} container={C} workId="w-1" page={page} onPage={onPage} />);
  return { repository, onPage, view };
}

describe('notes beside the slides', () => {
  it('typing keeps the page it was written at; leaving the notes places the question', async () => {
    const { repository } = setup(3);
    const area = (await screen.findByTestId('notes-text')) as HTMLTextAreaElement;
    await waitFor(() => expect(area.disabled).toBe(false));
    fireEvent.change(area, { target: { value: 'W', selectionStart: 1 } });
    expect(area.value).toBe('[p.3] W');
    fireEvent.change(area, { target: { value: '[p.3] Why 4?' } });
    fireEvent.blur(area);
    await waitFor(async () => expect((await repository.load(C)).freeCards).toHaveLength(2));
    const cards = (await repository.load(C)).freeCards;
    expect(cards.find((c) => c.notesFor === 'w-1')).toBeTruthy();
    const question = cards.find((c) => c.mark === 'question')!;
    expect(readText(question.text)).toBe('Why 4?');
    expect(question.at).toEqual({ workId: 'w-1', page: 3 });
    expect(await screen.findByTestId('notes-questions-placed')).toHaveTextContent('1 question placed on the board');
  });

  it('clicking a paragraph written at another page turns the slides there', async () => {
    const { onPage } = setup(1);
    const area = (await screen.findByTestId('notes-text')) as HTMLTextAreaElement;
    await waitFor(() => expect(area.disabled).toBe(false));
    fireEvent.change(area, { target: { value: '[p.5] Chunking' } });
    area.setSelectionRange(8, 8);
    fireEvent.click(area);
    expect(onPage).toHaveBeenCalledWith(5);
  });

  it('says how much room is left near the limit, and when a save did not go through', async () => {
    const { repository } = setup(1);
    const area = (await screen.findByTestId('notes-text')) as HTMLTextAreaElement;
    await waitFor(() => expect(area.disabled).toBe(false));
    expect(area.maxLength).toBe(MAX_TEXT_LENGTH);
    expect(screen.queryByTestId('notes-room')).toBeNull();
    fireEvent.change(area, { target: { value: '[p.1] ' + 'x'.repeat(MAX_TEXT_LENGTH - 1000) } });
    expect(screen.getByTestId('notes-room')).toHaveTextContent('Room for 994 more characters');
    fireEvent.blur(area);
    await waitFor(async () => expect((await repository.load(C)).freeCards).toHaveLength(1));

    vi.spyOn(repository, 'transact').mockRejectedValueOnce(new Error('disk full'));
    fireEvent.change(area, { target: { value: area.value + 'y' } });
    fireEvent.blur(area);
    expect(await screen.findByTestId('notes-unsaved')).toHaveTextContent('Not saved yet');
    fireEvent.change(area, { target: { value: area.value + 'z' } });
    fireEvent.blur(area);
    await waitFor(() => expect(screen.queryByTestId('notes-unsaved')).toBeNull());
  });
});
