import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { makeWork } from '../../domain/__fixtures__/domain-fixtures';
import { MemoryResearchRepository } from '../../application/research/researchRepository';
import { ResearchProvider, type ResearchContextValue } from './researchContext';
import { WorkDetailsForm } from './WorkDetailsForm';
import { publicationLine } from './Library';

afterEach(cleanup);

async function renderForm() {
  const repository = new MemoryResearchRepository();
  const work = makeWork({ volume: '12' });
  await repository.transact(async (tx) => {
    tx.putWork(work);
  });
  const onDone = vi.fn();
  const value = { repository } as unknown as ResearchContextValue;
  render(
    <ResearchProvider value={value}>
      <WorkDetailsForm work={work} onDone={onDone} />
    </ResearchProvider>,
  );
  return { repository, work, onDone };
}

describe('WorkDetailsForm', () => {
  it('starts on the type, shows what the work has, and saves the edits', async () => {
    const { repository, work, onDone } = await renderForm();
    expect(screen.getByTestId('work-details-type')).toHaveFocus();
    expect(screen.getByTestId('work-details-volume')).toHaveValue('12');
    expect(screen.getByTestId('work-details-authors')).toHaveValue('Doe, J.\nRoe, R.');

    fireEvent.change(screen.getByTestId('work-details-type'), { target: { value: 'journal-article' } });
    // The venue's label follows the type.
    expect(screen.getByText('Journal')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('work-details-issue'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('work-details-pages'), { target: { value: '10-20' } });
    fireEvent.click(screen.getByTestId('work-details-save'));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await repository.getWork(work.id)).toMatchObject({ workType: 'journal-article', volume: '12', issue: '3', pages: '10-20' });
  });

  it('shows the problems and saves nothing when the input is wrong', async () => {
    const { repository, work, onDone } = await renderForm();
    fireEvent.change(screen.getByTestId('work-details-title'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('work-details-year'), { target: { value: 'next year' } });
    fireEvent.click(screen.getByTestId('work-details-save'));
    expect(await screen.findByTestId('work-details-problems')).toHaveTextContent(/title/i);
    expect(screen.getByTestId('work-details-problems').querySelectorAll('li')).toHaveLength(2);
    expect(onDone).not.toHaveBeenCalled();
    expect(await repository.getWork(work.id)).toEqual(work);
  });

  it('Esc cancels without saving', async () => {
    const { repository, work, onDone } = await renderForm();
    fireEvent.change(screen.getByTestId('work-details-issue'), { target: { value: '9' } });
    fireEvent.keyDown(screen.getByTestId('work-details-issue'), { key: 'Escape' });
    expect(onDone).toHaveBeenCalled();
    expect(await repository.getWork(work.id)).toEqual(work);
  });
});

describe('publicationLine', () => {
  it('reads volume(issue): pages as far as the details go', () => {
    expect(publicationLine(makeWork({ volume: '12', issue: '3', pages: '10-20' }))).toBe('12(3): 10-20');
    expect(publicationLine(makeWork({ volume: '12' }))).toBe('12');
    expect(publicationLine(makeWork({ issue: '3' }))).toBe('(3)');
    expect(publicationLine(makeWork({ pages: '5' }))).toBe('5');
    expect(publicationLine(makeWork())).toBe('');
  });
});
