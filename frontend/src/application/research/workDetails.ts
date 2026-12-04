/**
 * Editing a Work's bibliographic details by hand: title, authors, year,
 * where it was published, its type and publication details (volume,
 * issue, pages, publisher, place).
 *
 * Imports fill these when they can; this is how the user corrects them
 * or completes a Work added from a bare DOI, URL or PDF. Every field the
 * user changes records the user as its source, so a later import never
 * silently overwrites it (`mergeWorks` keeps what the Work has).
 */

import {
  isWork,
  isWorkType,
  MAX_PUBLICATION_FIELD_LENGTH,
  nowIso,
  WORK_PUBLICATION_FIELDS,
  type MetadataSource,
  type Work,
  type WorkMetadataProvenance,
  type WorkType,
} from '../../domain/research';
import type { ResearchRepository } from './researchRepository';

export const USER_PROVIDER_ID = 'user';
export const MAX_TITLE_LENGTH = 1000;
export const MAX_AUTHORS = 500;

export interface WorkDetailsInput {
  readonly title: string;
  /** One per entry, "Family, Given" or as written. Blank entries are dropped. */
  readonly authors: readonly string[];
  /** Empty for unknown. */
  readonly year: string;
  readonly venue: string;
  /** Empty for unknown. */
  readonly workType: WorkType | '';
  readonly volume: string;
  readonly issue: string;
  readonly pages: string;
  readonly publisher: string;
  readonly publisherPlace: string;
}

export type WorkDetailsProblem = 'title-missing' | 'title-too-long' | 'year-invalid' | 'too-long' | 'too-many-authors';

export class WorkDetailsError extends Error {
  constructor(readonly problems: readonly WorkDetailsProblem[]) {
    super(`Work details rejected: ${problems.join(', ')}`);
    this.name = 'WorkDetailsError';
  }
}

/** A Work's details as the form shows them. */
export function workDetailsOf(work: Work): WorkDetailsInput {
  return {
    title: work.title,
    authors: work.authors,
    year: work.year !== undefined ? String(work.year) : '',
    venue: work.venue ?? '',
    workType: work.workType ?? '',
    volume: work.volume ?? '',
    issue: work.issue ?? '',
    pages: work.pages ?? '',
    publisher: work.publisher ?? '',
    publisherPlace: work.publisherPlace ?? '',
  };
}

/** Problems with the input; empty when it can be saved. */
export function checkWorkDetails(input: WorkDetailsInput): WorkDetailsProblem[] {
  const problems: WorkDetailsProblem[] = [];
  const title = input.title.trim();
  if (!title) problems.push('title-missing');
  if (title.length > MAX_TITLE_LENGTH) problems.push('title-too-long');
  const year = input.year.trim();
  if (year && !(/^\d{1,4}$/.test(year) && Number(year) >= 1 && Number(year) <= 2999)) problems.push('year-invalid');
  const texts = [input.venue, ...WORK_PUBLICATION_FIELDS.map((k) => input[k]), ...input.authors];
  if (texts.some((t) => t.trim().length > MAX_PUBLICATION_FIELD_LENGTH)) problems.push('too-long');
  if (input.authors.filter((a) => a.trim()).length > MAX_AUTHORS) problems.push('too-many-authors');
  return problems;
}

/** Save the user's edits. Unchanged fields keep their source; changed ones become the user's. */
export async function updateWorkDetails(
  repository: ResearchRepository,
  workId: string,
  input: WorkDetailsInput,
  at: string = nowIso(),
): Promise<Work> {
  const problems = checkWorkDetails(input);
  if (problems.length > 0) throw new WorkDetailsError(problems);
  const work = await repository.getWork(workId);
  if (!work) throw new Error(`Work ${workId} not found.`);

  const year = input.year.trim() ? Number(input.year.trim()) : undefined;
  const authors = input.authors.map((a) => a.trim()).filter(Boolean);
  const text = (value: string) => value.trim() || undefined;
  const next: Record<string, unknown> = { ...work, title: input.title.trim(), authors, updatedAt: at };
  const set = (key: string, value: unknown) => {
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
  };
  set('year', year);
  set('venue', text(input.venue));
  set('workType', isWorkType(input.workType) ? input.workType : undefined);
  for (const k of WORK_PUBLICATION_FIELDS) set(k, text(input[k]));

  const source: MetadataSource = { providerId: USER_PROVIDER_ID, at };
  const provenance: { -readonly [K in keyof WorkMetadataProvenance]?: MetadataSource } = { ...work.metadataProvenance };
  const tracked = ['title', 'authors', 'year', 'venue', 'workType', ...WORK_PUBLICATION_FIELDS] as const;
  let changed = false;
  for (const k of tracked) {
    const before = JSON.stringify(work[k] ?? null);
    const after = JSON.stringify(next[k] ?? null);
    if (before === after) continue;
    changed = true;
    if (next[k] === undefined) delete provenance[k];
    else provenance[k] = source;
  }
  if (!changed) return work;
  next.metadataProvenance = provenance;
  if (!isWork(next)) throw new Error('Edited Work is not valid.');
  await repository.transact(async (tx) => {
    tx.putWork(next);
  });
  return next;
}
