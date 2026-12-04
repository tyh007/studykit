/**
 * Edit a source's bibliographic details: type, title, authors, year,
 * where it was published, volume, issue, pages, publisher and place.
 * Citation styles are laid out from these (GB/T 7714 needs the type and
 * the volume / issue / pages); imports fill them when they can.
 */

import React from 'react';
import { WORK_TYPES, type Work, type WorkType } from '../../domain/research';
import {
  checkWorkDetails,
  updateWorkDetails,
  workDetailsOf,
  WorkDetailsError,
  type WorkDetailsInput,
  type WorkDetailsProblem,
} from '../../application/research/workDetails';
import { useT, type MessageKey } from '../../shared/i18n';
import { workTypeLabelKey } from './workTypeLabel';
import { Button } from '../../shared/ui/Button';
import { useResearchDeps } from './researchContext';

export interface WorkDetailsFormProps {
  readonly work: Work;
  readonly onDone: () => void;
}


const PROBLEM: Record<WorkDetailsProblem, MessageKey> = {
  'title-missing': 'workDetails.problem.title-missing',
  'title-too-long': 'workDetails.problem.title-too-long',
  'year-invalid': 'workDetails.problem.year-invalid',
  'too-long': 'workDetails.problem.too-long',
  'too-many-authors': 'workDetails.problem.too-many-authors',
};

/** What "venue" means for this type of work. */
function venueLabel(type: WorkType | ''): MessageKey {
  switch (type) {
    case 'journal-article':
      return 'workDetails.venue.journal';
    case 'book-chapter':
      return 'workDetails.venue.book';
    case 'conference-paper':
      return 'workDetails.venue.conference';
    case 'preprint':
    case 'dataset':
      return 'workDetails.venue.repository';
    default:
      return 'workDetails.venue.other';
  }
}

function publisherLabel(type: WorkType | ''): MessageKey {
  if (type === 'thesis') return 'workDetails.publisher.thesis';
  if (type === 'report') return 'workDetails.publisher.report';
  return 'workDetails.publisher';
}

export function WorkDetailsForm({ work, onDone }: WorkDetailsFormProps): React.ReactElement {
  const t = useT();
  const deps = useResearchDeps();
  const initial = React.useMemo(() => workDetailsOf(work), [work]);
  const [draft, setDraft] = React.useState<WorkDetailsInput>(initial);
  const [authorsText, setAuthorsText] = React.useState(initial.authors.join('\n'));
  const [problems, setProblems] = React.useState<readonly WorkDetailsProblem[]>([]);
  const [failure, setFailure] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const id = React.useId();
  const typeRef = React.useRef<HTMLSelectElement>(null);
  React.useEffect(() => typeRef.current?.focus(), []);

  const field = (key: Exclude<keyof WorkDetailsInput, 'authors' | 'workType'>, label: MessageKey, opts: { wide?: boolean; inputMode?: 'numeric' } = {}) => (
    <label className={`work-details__field${opts.wide ? ' work-details__field--wide' : ''}`} htmlFor={`${id}-${key}`}>
      <span>{t(label)}</span>
      <input
        id={`${id}-${key}`}
        className="research-input"
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        {...(opts.inputMode ? { inputMode: opts.inputMode } : {})}
        data-testid={`work-details-${key}`}
      />
    </label>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input: WorkDetailsInput = { ...draft, authors: authorsText.split('\n') };
    const found = checkWorkDetails(input);
    setProblems(found);
    if (found.length > 0) return;
    setSaving(true);
    setFailure(null);
    try {
      await updateWorkDetails(deps.repository, work.id, input);
      onDone();
    } catch (error) {
      if (error instanceof WorkDetailsError) setProblems(error.problems);
      else setFailure(t('workDetails.saveFailed', { message: error instanceof Error ? error.message : String(error) }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="work-details"
      aria-labelledby={`${id}-heading`}
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onDone();
        }
      }}
      data-testid="work-details-form"
    >
      <h3 id={`${id}-heading`} className="work-details__heading">
        {t('workDetails.heading')}
      </h3>
      <p className="work-details__hint">{t('workDetails.hint')}</p>
      <div className="work-details__grid">
        <label className="work-details__field" htmlFor={`${id}-type`}>
          <span>{t('workDetails.type')}</span>
          <select
            ref={typeRef}
            id={`${id}-type`}
            className="research-input"
            value={draft.workType}
            onChange={(e) => setDraft({ ...draft, workType: e.target.value as WorkType | '' })}
            data-testid="work-details-type"
          >
            <option value="">{t('workDetails.typeUnknown')}</option>
            {WORK_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(workTypeLabelKey(type))}
              </option>
            ))}
          </select>
        </label>
        {field('year', 'workDetails.year', { inputMode: 'numeric' })}
        {field('title', 'workDetails.title', { wide: true })}
        <label className="work-details__field work-details__field--wide" htmlFor={`${id}-authors`}>
          <span>{t('workDetails.authors')}</span>
          <textarea
            id={`${id}-authors`}
            className="research-input"
            rows={Math.min(6, Math.max(2, authorsText.split('\n').length))}
            value={authorsText}
            onChange={(e) => setAuthorsText(e.target.value)}
            data-testid="work-details-authors"
          />
        </label>
        {field('venue', venueLabel(draft.workType), { wide: true })}
        {field('volume', 'workDetails.volume')}
        {field('issue', 'workDetails.issue')}
        {field('pages', 'workDetails.pages')}
        {field('publisher', publisherLabel(draft.workType))}
        {field('publisherPlace', 'workDetails.place')}
      </div>
      {(problems.length > 0 || failure) && (
        <ul className="work-details__problems" role="alert" data-testid="work-details-problems">
          {problems.map((p) => (
            <li key={p}>{t(PROBLEM[p])}</li>
          ))}
          {failure && <li>{failure}</li>}
        </ul>
      )}
      <div className="work-details__actions">
        <Button type="submit" size="sm" disabled={saving} data-testid="work-details-save">
          {saving ? t('workDetails.saving') : t('workDetails.save')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone} data-testid="work-details-cancel">
          {t('workDetails.cancel')}
        </Button>
      </div>
    </form>
  );
}
