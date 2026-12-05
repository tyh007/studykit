/**
 * v0.6 W7 — "What the AI remembers" (plan §5A.1).
 *
 * Two groups: mine (used in all my projects, never shared) and this
 * project's (shared with its members). Every memory links back to where
 * it came from, and can be edited, set aside or deleted. Personal memory
 * can be switched off as a whole. Only confirmed memories reach the AI;
 * drafts wait here for a person.
 */

import React from 'react';
import {
  confirmMemory,
  editMemory,
  forgetMemory,
  retireMemory,
  type ConversationDeps,
} from '../../application/conversation/conversationUseCases';
import type { MemoryItem, SourceLink } from '../../domain/conversation';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { useI18n, type MessageKey } from '../../shared/i18n';
import './memory.css';

export interface MemoryPageProps {
  readonly deps: ConversationDeps;
  readonly project: EntityContainer;
  readonly projectMemories: readonly MemoryItem[];
  readonly personal: EntityContainer;
  readonly personalMemories: readonly MemoryItem[];
  readonly personalOn: boolean;
  readonly onPersonalOn: (on: boolean) => void;
  /** Whether this person may change the project's memory (owner / editor). */
  readonly canEditProject: boolean;
  /** userId → name, for who confirmed a memory. */
  readonly names: Readonly<Record<string, string>>;
  /** The memory to show first (from an answer's "used memory"). */
  readonly focusId?: string | null;
  readonly onOpenSource: (source: SourceLink) => void;
}

const SOURCE_LABEL: Record<SourceLink['type'], MessageKey> = {
  answer: 'memory.source.answer',
  message: 'memory.source.message',
  decision: 'memory.source.decision',
  excerpt: 'memory.source.excerpt',
  card: 'memory.source.card',
};

const ORDER: Record<MemoryItem['status'], number> = { draft: 0, active: 1, retired: 2 };

function sorted(list: readonly MemoryItem[]): MemoryItem[] {
  return [...list].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt.localeCompare(a.updatedAt));
}

export function MemoryPage(props: MemoryPageProps): React.ReactElement {
  const { t } = useI18n();
  const [error, setError] = React.useState<string | null>(null);
  const run = React.useCallback(
    (fn: () => Promise<unknown>) => {
      setError(null);
      void fn().catch((e: unknown) => setError(t('memory.failed', { message: e instanceof Error ? e.message : String(e) })));
    },
    [t],
  );

  React.useEffect(() => {
    if (!props.focusId) return;
    const el = document.getElementById(`memory-${props.focusId}`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [props.focusId]);

  return (
    <div className="memory-page" data-testid="memory-page">
      <header className="memory-page__head">
        <h2 className="memory-page__title">{t('memory.title')}</h2>
        <p className="memory-page__lede">{t('memory.lede')}</p>
      </header>
      {error && (
        <p className="memory-page__problem" role="alert">
          {error}
        </p>
      )}

      <section className="memory-group" aria-labelledby="memory-group-mine" data-testid="memory-group-mine">
        <div className="memory-group__head">
          <h3 id="memory-group-mine">{t('memory.mine.title')}</h3>
          <label className="memory-switch">
            <input type="checkbox" checked={props.personalOn} onChange={(e) => props.onPersonalOn(e.target.checked)} data-testid="memory-personal-switch" />
            <span>{t('memory.mine.switch')}</span>
          </label>
        </div>
        <p className="memory-group__hint">{props.personalOn ? t('memory.mine.hint') : t('memory.mine.off')}</p>
        <MemoryList
          items={sorted(props.personalMemories)}
          container={props.personal}
          editable
          muted={!props.personalOn}
          empty={t('memory.mine.empty')}
          {...props}
          run={run}
        />
      </section>

      <section className="memory-group" aria-labelledby="memory-group-project" data-testid="memory-group-project">
        <div className="memory-group__head">
          <h3 id="memory-group-project">{t('memory.project.title')}</h3>
        </div>
        <p className="memory-group__hint">{t(props.canEditProject ? 'memory.project.hint' : 'memory.project.readOnly')}</p>
        <MemoryList
          items={sorted(props.projectMemories)}
          container={props.project}
          editable={props.canEditProject}
          muted={false}
          empty={t('memory.project.empty')}
          {...props}
          run={run}
        />
      </section>
    </div>
  );
}

interface MemoryListProps extends MemoryPageProps {
  readonly items: readonly MemoryItem[];
  readonly container: EntityContainer;
  readonly editable: boolean;
  readonly muted: boolean;
  readonly empty: string;
  readonly run: (fn: () => Promise<unknown>) => void;
}

function MemoryList(props: MemoryListProps): React.ReactElement {
  if (props.items.length === 0) return <p className="memory-group__empty">{props.empty}</p>;
  return (
    <ul className={`memory-list${props.muted ? ' is-muted' : ''}`}>
      {props.items.map((m) => (
        <MemoryRow key={m.id} memory={m} {...props} />
      ))}
    </ul>
  );
}

function MemoryRow(props: MemoryListProps & { readonly memory: MemoryItem }): React.ReactElement {
  const { t, format } = useI18n();
  const { memory, deps, container, run, editable } = props;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const text = readText(memory.content);
  const me = deps.actor.userId;
  const who = (userId: string): string => (userId === me ? t('memory.you') : props.names[userId] ?? t('memory.member'));

  const status =
    memory.status === 'draft'
      ? t('memory.status.draft')
      : memory.status === 'retired'
        ? t('memory.status.retired')
        : memory.confirmedBy && memory.confirmedAt
          ? t('memory.status.active', { name: who(memory.confirmedBy.userId), date: format.date(memory.confirmedAt) })
          : '';

  return (
    <li
      id={`memory-${memory.id}`}
      tabIndex={-1}
      className={`memory-row is-${memory.status}${props.focusId === memory.id ? ' is-focus' : ''}`}
      data-testid="memory-row"
      data-memory-status={memory.status}
    >
      {editing ? (
        <form
          className="memory-row__edit"
          onSubmit={(e) => {
            e.preventDefault();
            const next = draft.trim();
            if (!next) return;
            setEditing(false);
            run(() => editMemory(deps, container, memory.id, next));
          }}
        >
          <textarea
            className="memory-row__input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label={t('memory.edit.label')}
            rows={2}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            data-testid="memory-edit-input"
          />
          <div className="memory-row__actions">
            <button type="submit" className="memory-button is-primary" disabled={!draft.trim()} data-testid="memory-edit-save">
              {t('memory.edit.save')}
            </button>
            <button type="button" className="memory-button" onClick={() => setEditing(false)}>
              {t('memory.edit.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <p className="memory-row__text">{text}</p>
      )}
      <p className="memory-row__meta">
        <span className="memory-row__status">{status}</span>
        {memory.sources.length > 0 && (
          <span className="memory-row__sources">
            {t('memory.from')}
            {memory.sources.map((source, i) => (
              <button key={`${source.type}:${source.id}:${i}`} type="button" className="memory-link" onClick={() => props.onOpenSource(source)} data-testid="memory-source">
                {t(SOURCE_LABEL[source.type])}
                {source.projectId && source.projectId !== props.project.id ? ` ${t('memory.source.elsewhere')}` : ''}
              </button>
            ))}
          </span>
        )}
      </p>
      {editable && !editing && (
        <div className="memory-row__actions">
          {confirmingDelete ? (
            <>
              <span className="memory-row__warn">{t('memory.delete.confirm')}</span>
              <button type="button" className="memory-button is-danger" onClick={() => run(() => forgetMemory(deps, container, memory.id))} data-testid="memory-delete-confirm">
                {t('memory.delete')}
              </button>
              <button type="button" className="memory-button" onClick={() => setConfirmingDelete(false)}>
                {t('memory.edit.cancel')}
              </button>
            </>
          ) : (
            <>
              {memory.status !== 'active' && (
                <button type="button" className="memory-button is-primary" onClick={() => run(() => confirmMemory(deps, container, memory.id))} data-testid="memory-confirm">
                  {t(memory.status === 'draft' ? 'memory.confirm' : 'memory.useAgain')}
                </button>
              )}
              <button
                type="button"
                className="memory-button"
                onClick={() => {
                  setDraft(text);
                  setEditing(true);
                }}
                data-testid="memory-edit"
              >
                {t('memory.edit')}
              </button>
              {memory.status === 'active' && (
                <button type="button" className="memory-button" onClick={() => run(() => retireMemory(deps, container, memory.id))} data-testid="memory-retire">
                  {t('memory.retire')}
                </button>
              )}
              <button type="button" className="memory-button" onClick={() => setConfirmingDelete(true)} data-testid="memory-delete">
                {t('memory.delete')}
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}
