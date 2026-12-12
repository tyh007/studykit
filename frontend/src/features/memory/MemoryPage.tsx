/**
 * v0.6 W7 — "What the AI remembers" (plan §5A.1).
 *
 * Two groups: mine (used in all my projects, never shared) and this
 * project's (shared with its members). Every memory links back to where
 * it came from, and can be edited, set aside or deleted. Personal memory
 * can be switched off as a whole. Only confirmed memories reach the AI;
 * drafts wait here for a person.
 *
 * Memory P1: search; headings by topic; pin (always given to the AI, at
 * most five); the last few wordings, to put one back; memories not used
 * for a long time gathered under "Long unused" (still found by search).
 */

import React from 'react';
import {
  confirmMemory,
  editMemory,
  forgetMemory,
  pinMemory,
  restoreMemoryRevision,
  retireMemory,
  setMemoryTopic,
  ConversationError,
  type ConversationDeps,
} from '../../application/conversation/conversationUseCases';
import { readMemoryUse, subscribeMemoryUse, type MemoryUseMap } from '../../application/memory/memoryUse';
import { isLongUnused, isStale, pieces } from '../../application/memory/retrieval';
import { MEMORY_CAP, PINNED_LIMIT, standingOf, type MemoryItem, type SourceLink, type TidyRun } from '../../domain/conversation';
import { DAILY_TOKENS } from '../../application/memory/feedbackGate';
import { TidyRecord } from './TidyRecord';
import { MemoryMap, SOURCE_LABEL } from './MemoryMap';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { useI18n, type MessageKey, errorDetail } from '../../shared/i18n';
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
  /** Memory P2: the tidy-up's runs here and on my own memory. */
  readonly projectRuns?: readonly TidyRun[];
  readonly personalRuns?: readonly TidyRun[];
  /** The automatic tidy-up on this device. */
  readonly tidyOn?: boolean;
  readonly onTidyOn?: (on: boolean) => void;
  /** "Tidy now": absent when there is no model. */
  readonly onTidyNow?: () => Promise<void>;
  /**
   * v0.6 S5: in a course, the questions I keep coming back to in review
   * (from my own review on this device). Remembered only when I choose.
   */
  readonly comingBack?: readonly { readonly cardId: string; readonly text: string; readonly remembered: boolean }[];
  readonly onRememberQuestion?: (cardId: string, text: string) => Promise<unknown>;
  /** Opened outside any project (from the home page): only my own memory. */
  readonly personalOnly?: boolean;
  /** How many skills there are alongside each memory, for the map. */
  readonly skillCounts?: { readonly personal?: number; readonly project?: number };
  readonly onOpenSkills?: () => void;
  /** The map by default; the list when opened at one memory. */
  readonly initialView?: 'map' | 'list';
}


const ORDER: Record<MemoryItem['status'], number> = { draft: 0, active: 1, retired: 2 };

function sorted(list: readonly MemoryItem[]): MemoryItem[] {
  return [...list].sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) ||
      (a.topic ?? '\uffff').localeCompare(b.topic ?? '\uffff') ||
      b.updatedAt.localeCompare(a.updatedAt),
  );
}

/** Search: the words, or two-character pieces of Chinese, in the memory or its topic. */
function matches(memory: MemoryItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const text = `${readText(memory.content)} ${memory.topic ?? ''}`.toLowerCase();
  if (text.includes(q)) return true;
  // Most of what was typed: "筛选标准" finds "筛选只纳入…".
  const wanted = pieces(q);
  const have = pieces(text);
  let found = 0;
  for (const p of wanted) if (have.has(p)) found += 1;
  return wanted.size > 0 && found / wanted.size >= 0.3;
}

export function MemoryPage(props: MemoryPageProps): React.ReactElement {
  const { t } = useI18n();
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const use = React.useSyncExternalStore(subscribeMemoryUse, () => readMemoryUse(props.deps.actor.userId));
  const run = React.useCallback(
    (fn: () => Promise<unknown>) => {
      setError(null);
      void fn().catch((e: unknown) =>
        setError(
          e instanceof ConversationError && e.problem === 'too-many-pinned'
            ? t('memory.pin.full', { count: PINNED_LIMIT })
            : t('memory.failed', { message: errorDetail(e) }),
        ),
      );
    },
    [t],
  );
  const [tidying, setTidying] = React.useState(false);
  const searching = query.trim().length > 0;
  const [view, setView] = React.useState<'map' | 'list'>(props.focusId ? 'list' : props.initialView ?? 'map');
  const [focus, setFocus] = React.useState<string | null>(props.focusId ?? null);
  React.useEffect(() => {
    if (props.focusId) {
      setFocus(props.focusId);
      setView('list');
    }
  }, [props.focusId]);
  // A search lists what it found.
  const showMap = view === 'map' && !searching;
  const showInList = React.useCallback((memoryId: string | null) => {
    setFocus(memoryId);
    setView('list');
  }, []);
  const mine = sorted(props.personalMemories.filter((m) => matches(m, query)));
  const project = sorted(props.projectMemories.filter((m) => matches(m, query)));

  React.useEffect(() => {
    if (!focus || view !== 'list') return;
    const el = document.getElementById(`memory-${focus}`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [focus, view]);

  return (
    <div className="memory-page" data-testid="memory-page">
      <header className="memory-page__head">
        <h2 className="memory-page__title">{t('memory.title')}</h2>
        <p className="memory-page__lede">{t('memory.lede')}</p>
        <div className="memory-page__view" role="group" aria-label={t('memory.view.label')}>
          {(['map', 'list'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={`memory-page__view-button${view === v ? ' is-on' : ''}`}
              aria-pressed={view === v}
              onClick={() => setView(v)}
              data-testid={`memory-view-${v}`}
            >
              {t(v === 'map' ? 'memory.view.map' : 'memory.view.list')}
            </button>
          ))}
        </div>
        <input
          type="search"
          className="memory-page__search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('memory.search')}
          aria-label={t('memory.search')}
          data-testid="memory-search"
        />
        {props.onTidyOn && (
          <div className="memory-page__tidy">
            <label className="memory-switch">
              <input type="checkbox" checked={props.tidyOn ?? true} onChange={(e) => props.onTidyOn?.(e.target.checked)} data-testid="memory-tidy-switch" />
              <span>{t('memory.tidy.switch')}</span>
            </label>
            {props.onTidyNow && (
              <button
                type="button"
                className="memory-button"
                disabled={tidying}
                aria-busy={tidying}
                onClick={() => {
                  setTidying(true);
                  run(() => props.onTidyNow!().finally(() => setTidying(false)));
                }}
                data-testid="memory-tidy-now"
              >
                {t(tidying ? 'memory.tidy.running' : 'memory.tidy.now')}
              </button>
            )}
            <p className="memory-group__hint">{t(props.tidyOn ?? true ? 'memory.tidy.hint' : 'memory.tidy.off', { tokens: DAILY_TOKENS })}</p>
          </div>
        )}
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
        {showMap ? (
          <MemoryMap
            memories={props.personalMemories}
            runs={props.personalRuns ?? []}
            cap={MEMORY_CAP.personal}
            use={use}
            {...(props.skillCounts?.personal !== undefined ? { skillCount: props.skillCounts.personal } : {})}
            {...(props.onOpenSkills ? { onOpenSkills: props.onOpenSkills } : {})}
            onOpenSource={props.onOpenSource}
            onShowInList={showInList}
            empty={t('memory.mine.empty')}
            projectId={props.project.id}
          />
        ) : (
          <>
            {props.personalRuns && (
              <TidyRecord deps={props.deps} container={props.personal} memories={props.personalMemories} runs={props.personalRuns} cap={MEMORY_CAP.personal} editable run={run} />
            )}
            <MemoryList
              items={mine}
              container={props.personal}
              editable
              muted={!props.personalOn}
              empty={t(searching ? 'memory.search.none' : 'memory.mine.empty')}
              use={use}
              searching={searching}
              {...props}
              focusId={focus}
              run={run}
            />
          </>
        )}
      </section>

      {props.comingBack && props.comingBack.length > 0 && !searching && (
        <section className="memory-group" aria-labelledby="memory-group-back" data-testid="memory-coming-back">
          <div className="memory-group__head">
            <h3 id="memory-group-back">{t('memory.comingBack.title')}</h3>
          </div>
          <p className="memory-group__hint">{t('memory.comingBack.hint')}</p>
          <ul className="memory-list">
            {props.comingBack.map((q) => (
              <li key={q.cardId} className="memory-row" data-testid="memory-coming-back-row">
                <p className="memory-row__text">{q.text}</p>
                <div className="memory-row__actions">
                  {q.remembered ? (
                    <span className="memory-row__meta">{t('memory.comingBack.remembered')}</span>
                  ) : (
                    <button type="button" className="memory-button" onClick={() => run(() => props.onRememberQuestion!(q.cardId, q.text))} data-testid="memory-coming-back-remember">
                      {t('memory.comingBack.remember')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!props.personalOnly && (
        <section className="memory-group" aria-labelledby="memory-group-project" data-testid="memory-group-project">
          <div className="memory-group__head">
            <h3 id="memory-group-project">{t('memory.project.title')}</h3>
          </div>
          <p className="memory-group__hint">{t(props.canEditProject ? 'memory.project.hint' : 'memory.project.readOnly')}</p>
          {showMap ? (
            <MemoryMap
              memories={props.projectMemories}
              runs={props.projectRuns ?? []}
              cap={MEMORY_CAP.team}
              use={use}
              {...(props.skillCounts?.project !== undefined ? { skillCount: props.skillCounts.project } : {})}
              {...(props.onOpenSkills ? { onOpenSkills: props.onOpenSkills } : {})}
              onOpenSource={props.onOpenSource}
              onShowInList={showInList}
              empty={t('memory.project.empty')}
              projectId={props.project.id}
            />
          ) : (
            <>
              {props.projectRuns && (
                <TidyRecord deps={props.deps} container={props.project} memories={props.projectMemories} runs={props.projectRuns} cap={MEMORY_CAP.team} editable={props.canEditProject} run={run} />
              )}
              <MemoryList
                items={project}
                container={props.project}
                editable={props.canEditProject}
                muted={false}
                empty={t(searching ? 'memory.search.none' : 'memory.project.empty')}
                use={use}
                searching={searching}
                {...props}
                focusId={focus}
                run={run}
              />
            </>
          )}
        </section>
      )}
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
  readonly use: MemoryUseMap;
  readonly searching: boolean;
}

function MemoryList(props: MemoryListProps): React.ReactElement {
  const t = useI18n().t;
  if (props.items.length === 0) return <p className="memory-group__empty">{props.empty}</p>;
  const now = Date.now();
  // Long unused: kept apart (a search shows everything together).
  const unused = props.searching ? [] : props.items.filter((m) => m.status === 'active' && isLongUnused(m, props.use.get(m.id), now));
  const main = props.items.filter((m) => !unused.includes(m));
  const rows = (list: readonly MemoryItem[]) => {
    let topic: string | undefined;
    return list.flatMap((m) => {
      const out: React.ReactElement[] = [];
      if (m.status === 'active' && m.topic && m.topic !== topic) {
        out.push(
          <li key={`topic:${m.topic}:${m.id}`} className="memory-topic" data-testid="memory-topic">
            {m.topic}
          </li>,
        );
      }
      if (m.status === 'active') topic = m.topic;
      out.push(<MemoryRow key={m.id} memory={m} {...props} />);
      return out;
    });
  };
  return (
    <>
      <ul className={`memory-list${props.muted ? ' is-muted' : ''}`}>{rows(main)}</ul>
      {unused.length > 0 && (
        <details className="memory-unused" data-testid="memory-unused">
          <summary>{t('memory.unused', { count: unused.length })}</summary>
          <p className="memory-group__hint">{t('memory.unused.hint')}</p>
          <ul className={`memory-list${props.muted ? ' is-muted' : ''}`}>{rows(unused)}</ul>
        </details>
      )}
    </>
  );
}

function MemoryRow(props: MemoryListProps & { readonly memory: MemoryItem }): React.ReactElement {
  const { t, format } = useI18n();
  const { memory, deps, container, run, editable } = props;
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [topicDraft, setTopicDraft] = React.useState<string | null>(null);
  const text = readText(memory.content);
  const organized = standingOf(memory) === 'organized';
  const stale = memory.status === 'active' && isStale(memory, Date.now());
  const me = deps.actor.userId;
  const who = (userId: string): string => (userId === me ? t('memory.you') : props.names[userId] ?? t('memory.member'));

  const status =
    memory.status === 'draft'
      ? t(organized ? 'memory.status.staged' : 'memory.status.draft')
      : memory.status === 'retired'
        ? t('memory.status.retired')
        : organized
          ? t('memory.status.organized')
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
        <p className="memory-row__text">
          {memory.pinned && <span className="memory-row__pin">{t('memory.pinned')}</span>}
          {text}
        </p>
      )}
      <p className="memory-row__meta">
        <span className="memory-row__status">{status}</span>
        {stale && <span className="memory-row__stale">{t('memory.stale')}</span>}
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
      {memory.revisions && memory.revisions.length > 0 && (
        <details className="memory-row__history" data-testid="memory-history">
          <summary>{t('memory.history', { count: memory.revisions.length })}</summary>
          <ol>
            {memory.revisions.map((r, i) => (
              <li key={`${r.at}:${i}`}>
                <span className="memory-row__old">{readText(r.content)}</span>
                <span className="memory-row__when">{t('memory.history.when', { name: r.by.kind === 'user' ? who(r.by.userId) : t('memory.byTidy'), date: format.date(r.at) })}</span>
                {editable && (
                  <button type="button" className="memory-link" onClick={() => run(() => restoreMemoryRevision(deps, container, memory.id, i))} data-testid="memory-restore">
                    {t('memory.history.restore')}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      {editable && topicDraft !== null && (
        <form
          className="memory-row__topic"
          onSubmit={(e) => {
            e.preventDefault();
            const next = topicDraft;
            setTopicDraft(null);
            run(() => setMemoryTopic(deps, container, memory.id, next));
          }}
        >
          <input
            className="memory-row__input"
            value={topicDraft}
            onChange={(e) => setTopicDraft(e.target.value)}
            maxLength={80}
            aria-label={t('memory.topic.label')}
            placeholder={t('memory.topic.placeholder')}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            data-testid="memory-topic-input"
          />
          <button type="submit" className="memory-button is-primary">
            {t('memory.edit.save')}
          </button>
          <button type="button" className="memory-button" onClick={() => setTopicDraft(null)}>
            {t('memory.edit.cancel')}
          </button>
        </form>
      )}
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
                <button type="button" className="memory-button" onClick={() => run(() => pinMemory(deps, container, memory.id, !memory.pinned))} data-testid="memory-pin">
                  {t(memory.pinned ? 'memory.unpin' : 'memory.pin')}
                </button>
              )}
              {topicDraft === null && (
                <button type="button" className="memory-button" onClick={() => setTopicDraft(memory.topic ?? '')} data-testid="memory-topic-edit">
                  {t('memory.topic')}
                </button>
              )}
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
