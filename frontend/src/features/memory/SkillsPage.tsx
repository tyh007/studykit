/**
 * v0.6 W7 — skills (plan §5A.1, §7.7).
 *
 * Built-in skills are part of the app and read-only. Anyone can write
 * their own (kept to themselves, used in all their projects), save one
 * from a question that worked, share one with the project, and export
 * any as plain text. Every change is a new version; a shared copy
 * records the version it came from.
 */

import React from 'react';
import { removeSkill, saveSkill, shareSkill, type ConversationDeps } from '../../application/conversation/conversationUseCases';
import { mayImproveByItself, type Skill, type SourceLink } from '../../domain/conversation';
import {
  acceptAddition,
  dropAddition,
  isSeldomUsed,
  keepTrial,
  lookAlike,
  putSkillAway,
  putSkillBack,
  restoreSkillVersion,
  setAutoImprove,
} from '../../application/memory/skillEvolution';
import { readSkillUse, subscribeSkillUse } from '../../application/memory/skillUse';
import { SkillLines } from './SkillLines';
import type { EntityContainer } from '../../domain/entityMeta';
import { BUILTIN_SKILLS, skillAsText, type BuiltinSkill } from '../../domain/skills';
import { readText } from '../../domain/text';
import { useI18n, type MessageKey, errorDetail } from '../../shared/i18n';
import './memory.css';

/** A skill to start from: what was asked, and where. */
export interface SkillDraft {
  readonly instructions: string;
  readonly sources: readonly SourceLink[];
}

export interface SkillsPageProps {
  readonly deps: ConversationDeps;
  readonly project: EntityContainer;
  readonly projectSkills: readonly Skill[];
  readonly personal: EntityContainer;
  readonly personalSkills: readonly Skill[];
  /** Whether this person may add to the project's skills (owner / editor). */
  readonly canEditProject: boolean;
  /** Opened outside any project (from the home page): only my own skills. */
  readonly personalOnly?: boolean;
  readonly names: Readonly<Record<string, string>>;
  /** Open with the editor filled in ("Save as skill" in the conversation). */
  readonly draft?: SkillDraft | null;
  /** The map by default (versions drawn); the list to change them. */
  readonly initialView?: 'map' | 'list';
}

type Editing =
  | { readonly mode: 'new'; readonly where: 'personal' | 'project'; readonly draft: SkillDraft | null }
  | { readonly mode: 'edit'; readonly skill: Skill; readonly container: EntityContainer };

function download(name: string, text: string): void {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name.trim().replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60) || 'skill'}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function SkillsPage(props: SkillsPageProps): React.ReactElement {
  const { t } = useI18n();
  const [editing, setEditing] = React.useState<Editing | null>(props.draft ? { mode: 'new', where: 'personal', draft: props.draft } : null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const run = React.useCallback(
    (fn: () => Promise<unknown>, done?: string) => {
      setError(null);
      setNotice(null);
      void fn()
        .then(() => done && setNotice(done))
        .catch((e: unknown) => setError(t('memory.failed', { message: errorDetail(e) })));
    },
    [t],
  );
  const [view, setView] = React.useState<'map' | 'list'>(props.draft ? 'list' : props.initialView ?? 'map');
  const [focus, setFocus] = React.useState<string | null>(null);
  const showInList = React.useCallback((skillId: string) => {
    setFocus(skillId);
    setView('list');
  }, []);
  React.useEffect(() => {
    if (!focus || view !== 'list') return;
    const el = document.getElementById(`skill-${focus}`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, [focus, view]);
  const showMap = view === 'map' && !editing;
  const mineIds = new Set(props.personalSkills.map((s) => s.id));
  const skillUse = React.useSyncExternalStore(subscribeSkillUse, () => readSkillUse(props.deps.actor.userId));
  const inUse = props.personalSkills.filter((s) => !s.putAway);
  const away = props.personalSkills.filter((s) => s.putAway);
  const nameById = new Map(props.personalSkills.map((s) => [s.id, s.name]));
  const at = Date.now();
  const mine = (fn: (deps: ConversationDeps, c: EntityContainer, id: string) => Promise<unknown>, id: string) => () => run(() => fn(props.deps, props.personal, id));

  return (
    <div className="memory-page" data-testid="skills-page">
      <header className="memory-page__head">
        <h2 className="memory-page__title">{t('skills.title')}</h2>
        <p className="memory-page__lede">{t('skills.lede')}</p>
        <div className="memory-page__view" role="group" aria-label={t('memory.view.label')}>
          {(['map', 'list'] as const).map((v) => (
            <button
              key={v}
              type="button"
              className={`memory-page__view-button${view === v ? ' is-on' : ''}`}
              aria-pressed={view === v}
              onClick={() => setView(v)}
              data-testid={`skills-view-${v}`}
            >
              {t(v === 'map' ? 'memory.view.map' : 'memory.view.list')}
            </button>
          ))}
        </div>
        {!editing && (
          <button type="button" className="memory-button is-primary" onClick={() => setEditing({ mode: 'new', where: 'personal', draft: null })} data-testid="skills-new">
            {t('skills.new')}
          </button>
        )}
        {showMap && (
          <p className="memory-map__readout" data-testid="skills-readout">
            {t('skills.map.readout', {
              count: inUse.length,
              trying: inUse.filter((s) => s.challenger).length,
              away: away.length,
              builtin: BUILTIN_SKILLS.length,
            })}
          </p>
        )}
      </header>
      {error && (
        <p className="memory-page__problem" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="memory-page__notice" role="status">
          {notice}
        </p>
      )}

      {editing && (
        <SkillEditor
          {...props}
          editing={editing}
          onCancel={() => setEditing(null)}
          onSave={(input) =>
            run(async () => {
              if (editing.mode === 'edit') {
                await saveSkill(props.deps, editing.container, {
                  id: editing.skill.id,
                  name: input.name,
                  summary: input.summary,
                  instructions: input.instructions,
                  params: editing.skill.params,
                  origin: editing.skill.origin === 'builtin' ? 'own' : editing.skill.origin,
                  sources: editing.skill.sources,
                  sharedFrom: editing.skill.sharedFrom,
                });
              } else {
                const container = input.where === 'project' ? props.project : props.personal;
                const sources = editing.draft?.sources ?? [];
                await saveSkill(props.deps, container, {
                  name: input.name,
                  summary: input.summary,
                  instructions: input.instructions,
                  origin: sources.length > 0 ? 'distilled' : 'own',
                  sources,
                });
              }
              setEditing(null);
            }, t('skills.saved'))
          }
        />
      )}

      <section className="memory-group" aria-labelledby="skills-group-mine" data-testid="skills-group-mine">
        <div className="memory-group__head">
          <h3 id="skills-group-mine">{t('skills.mine.title')}</h3>
        </div>
        <p className="memory-group__hint">{t('skills.mine.hint')}</p>
        {inUse.length === 0 ? (
          <p className="memory-group__empty">{t('skills.mine.empty')}</p>
        ) : showMap ? (
          <SkillLines skills={inUse} use={skillUse} sharedCopies={props.projectSkills} onShowInList={showInList} testId="skills-map-mine" />
        ) : (
          <ul className="memory-list">
            {inUse.map((skill) => (
              <SkillRow
                key={skill.id}
                skill={skill}
                editable
                focused={focus === skill.id}
                evolving={{
                  seldom: isSeldomUsed(skill, skillUse[skill.id], at),
                  // Skills the tidy-up made are merged by it; hand-written ones only get a note.
                  lookAlike: skill.origin === 'tidied' ? null : lookAlike(skill, inUse)?.name ?? null,
                  onKeep: mine(keepTrial, skill.id),
                  onPutAway: mine(putSkillAway, skill.id),
                  onAccept: mine(acceptAddition, skill.id),
                  onDrop: mine(dropAddition, skill.id),
                  onAutoImprove: (on: boolean) => run(() => setAutoImprove(props.deps, props.personal, skill.id, on)),
                  onRestore: (version: number) => run(() => restoreSkillVersion(props.deps, props.personal, skill.id, version)),
                }}
                onEdit={() => setEditing({ mode: 'edit', skill, container: props.personal })}
                onRemove={() => run(() => removeSkill(props.deps, props.personal, skill.id))}
                {...(props.canEditProject
                  ? {
                      onShare: () =>
                        run(
                          () => shareSkill(props.deps, props.project, skill),
                          t('skills.sharedDone', { name: skill.name }),
                        ),
                      shared: props.projectSkills.find((s) => s.sharedFrom?.skillId === skill.id) ?? null,
                    }
                  : {})}
              />
            ))}
          </ul>
        )}
      </section>

      {away.length > 0 && (
        <details className="memory-group memory-unused" data-testid="skills-away">
          <summary>{t('skills.away.title', { count: away.length })}</summary>
          <ul className="memory-list">
            {away.map((skill) => (
              <li key={skill.id} className="memory-row" data-testid="skill-away-row">
                <p className="memory-row__text">
                  <strong>{skill.name}</strong>
                  {skill.summary ? ` — ${skill.summary}` : ''}
                </p>
                <p className="memory-row__meta">
                  <span>
                    {skill.putAway?.reason === 'merged'
                      ? t('skills.away.merged', { name: nameById.get(skill.putAway.into ?? '') ?? '' })
                      : t('skills.away.unused')}
                  </span>
                </p>
                <div className="memory-row__actions">
                  <button type="button" className="memory-button" onClick={mine(putSkillBack, skill.id)} data-testid="skill-put-back">
                    {t('skills.putBack')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}

      {!props.personalOnly && (
        <section className="memory-group" aria-labelledby="skills-group-project" data-testid="skills-group-project">
          <div className="memory-group__head">
            <h3 id="skills-group-project">{t('skills.project.title')}</h3>
          </div>
          <p className="memory-group__hint">{t(props.canEditProject ? 'skills.project.hint' : 'skills.project.readOnly')}</p>
          {props.projectSkills.length === 0 ? (
            <p className="memory-group__empty">{t('skills.project.empty')}</p>
          ) : showMap ? (
            <SkillLines skills={props.projectSkills} use={skillUse} onShowInList={showInList} testId="skills-map-project" />
          ) : (
            <ul className="memory-list">
              {props.projectSkills.map((skill) => (
                <SkillRow
                  key={skill.id}
                  skill={skill}
                  focused={focus === skill.id}
                  editable={props.canEditProject && !(skill.sharedFrom && mineIds.has(skill.sharedFrom.skillId))}
                  by={skill.createdBy.userId === props.deps.actor.userId ? t('memory.you') : props.names[skill.createdBy.userId] ?? t('memory.member')}
                  onEdit={() => setEditing({ mode: 'edit', skill, container: props.project })}
                  onRemove={() => run(() => removeSkill(props.deps, props.project, skill.id))}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {!showMap && (
      <section className="memory-group" aria-labelledby="skills-group-builtin" data-testid="skills-group-builtin">
        <div className="memory-group__head">
          <h3 id="skills-group-builtin">{t('skills.builtin.title')}</h3>
        </div>
        <p className="memory-group__hint">{t('skills.builtin.hint')}</p>
        <ul className="memory-list">
          {BUILTIN_SKILLS.map((skill) => (
            <BuiltinRow key={skill.id} skill={skill} />
          ))}
        </ul>
      </section>
      )}
    </div>
  );
}

function SkillEditor(
  props: SkillsPageProps & {
    readonly editing: Editing;
    readonly onCancel: () => void;
    readonly onSave: (input: { name: string; summary: string; instructions: string; where: 'personal' | 'project' }) => void;
  },
): React.ReactElement {
  const { t } = useI18n();
  const { editing } = props;
  const start = editing.mode === 'edit' ? editing.skill : null;
  const [name, setName] = React.useState(start?.name ?? '');
  const [summary, setSummary] = React.useState(start?.summary ?? '');
  const [instructions, setInstructions] = React.useState(start ? readText(start.instructions) : editing.mode === 'new' ? editing.draft?.instructions ?? '' : '');
  const [where, setWhere] = React.useState<'personal' | 'project'>(editing.mode === 'new' ? editing.where : 'personal');
  const ok = name.trim().length > 0 && instructions.trim().length > 0;
  const fromConversation = editing.mode === 'new' && (editing.draft?.sources.length ?? 0) > 0;

  return (
    <form
      className="skill-editor"
      data-testid="skill-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) props.onSave({ name, summary, instructions, where });
      }}
    >
      <h3 className="skill-editor__title">{t(editing.mode === 'edit' ? 'skills.editor.editTitle' : 'skills.editor.newTitle')}</h3>
      {fromConversation && <p className="memory-group__hint">{t('skills.editor.fromConversation')}</p>}
      <label className="skill-editor__field">
        <span>{t('skills.editor.name')}</span>
        <input
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('skills.editor.namePlaceholder')}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          data-testid="skill-editor-name"
        />
      </label>
      <label className="skill-editor__field">
        <span>{t('skills.editor.summary')}</span>
        <input value={summary} maxLength={400} onChange={(e) => setSummary(e.target.value)} placeholder={t('skills.editor.summaryPlaceholder')} data-testid="skill-editor-summary" />
      </label>
      <label className="skill-editor__field">
        <span>{t('skills.editor.instructions')}</span>
        <textarea
          value={instructions}
          rows={6}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder={t('skills.editor.instructionsPlaceholder')}
          data-testid="skill-editor-instructions"
        />
      </label>
      {editing.mode === 'new' && props.canEditProject && (
        <fieldset className="skill-editor__where">
          <legend>{t('skills.editor.where')}</legend>
          <label>
            <input type="radio" name="skill-where" checked={where === 'personal'} onChange={() => setWhere('personal')} />
            {t('skills.editor.whereMine')}
          </label>
          <label>
            <input type="radio" name="skill-where" checked={where === 'project'} onChange={() => setWhere('project')} data-testid="skill-editor-where-project" />
            {t('skills.editor.whereProject')}
          </label>
        </fieldset>
      )}
      <div className="memory-row__actions">
        <button type="submit" className="memory-button is-primary" disabled={!ok} data-testid="skill-editor-save">
          {t('skills.editor.save')}
        </button>
        <button type="button" className="memory-button" onClick={props.onCancel}>
          {t('memory.edit.cancel')}
        </button>
      </div>
    </form>
  );
}

function SkillRow(props: {
  readonly skill: Skill;
  readonly editable: boolean;
  readonly by?: string;
  readonly shared?: Skill | null;
  /** Opened from the map, to change it. */
  readonly focused?: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly onShare?: () => void;
  /** Memory P3, for my own skills: trial, additions, versions. */
  readonly evolving?: {
    readonly seldom: boolean;
    readonly lookAlike: string | null;
    readonly onKeep: () => void;
    readonly onPutAway: () => void;
    readonly onAccept: () => void;
    readonly onDrop: () => void;
    readonly onAutoImprove: (on: boolean) => void;
    readonly onRestore: (version: number) => void;
  };
}): React.ReactElement {
  const { t, format } = useI18n();
  const { skill, evolving } = props;
  const history = skill.history ?? [];
  const challenger = skill.challenger ?? null;
  const byItself = mayImproveByItself(skill);
  const [open, setOpen] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const instructions = readText(skill.instructions);
  const text = skillAsText({ ...skill, instructions });
  const origin: MessageKey =
    skill.origin === 'shared' ? 'skills.origin.shared' : skill.origin === 'distilled' ? 'skills.origin.distilled' : skill.origin === 'tidied' ? 'skills.origin.tidied' : 'skills.origin.own';
  const sharedCurrent = props.shared ? props.shared.sharedFrom?.version === skill.version : false;

  return (
    <li id={`skill-${skill.id}`} tabIndex={-1} className={`memory-row${props.focused ? ' is-focus' : ''}`} data-testid="skill-row">
      <p className="memory-row__text">
        <strong>{skill.name}</strong>
        {skill.summary ? ` — ${skill.summary}` : ''}
      </p>
      <p className="memory-row__meta">
        <span>{t('skills.version', { version: skill.version })}</span>
        <span>{t(origin, { name: props.by ?? '' })}</span>
        {props.shared && <span>{t(sharedCurrent ? 'skills.sharedCurrent' : 'skills.sharedOlder')}</span>}
        {evolving && skill.standing === 'trial' && <span className="skill-row__trial">{t('conversation.skill.trial')}</span>}
        {evolving && skill.improved && (
          <span>
            {t('skills.improved')} ·{' '}
            <button type="button" className="memory-link" onClick={() => evolving.onRestore(skill.improved!.fromVersion)} data-testid="skill-improved-undo">
              {t('skills.improved.undo')}
            </button>
          </span>
        )}
        {evolving?.seldom && <span>{t('skills.seldom')}</span>}
        {evolving?.lookAlike && <span>{t('skills.lookAlike', { name: evolving.lookAlike })}</span>}
      </p>
      {evolving && skill.standing === 'trial' && <p className="memory-group__hint">{t('skills.trial')}</p>}
      {evolving && challenger && challenger.fromVersion === skill.version && (
        <div className="skill-addition" data-testid="skill-addition">
          <p>{t(byItself ? 'skills.addition.trying' : 'skills.addition.waiting', { added: challenger.added })}</p>
          {challenger.why && <p className="memory-row__meta">{t('skills.addition.why', { why: challenger.why })}</p>}
          <div className="memory-row__actions">
            <button type="button" className="memory-button" onClick={evolving.onAccept} data-testid="skill-addition-accept">
              {t('skills.addition.accept')}
            </button>
            <button type="button" className="memory-button" onClick={evolving.onDrop} data-testid="skill-addition-drop">
              {t('skills.addition.drop')}
            </button>
          </div>
        </div>
      )}
      {evolving && (skill.origin === 'own' || skill.autoImprove !== undefined) && (
        <label className="skill-auto" title={t('skills.autoImprove.hint')}>
          <input type="checkbox" checked={byItself} onChange={(e) => evolving.onAutoImprove(e.target.checked)} data-testid="skill-auto-improve" />
          {t('skills.autoImprove')}
        </label>
      )}
      {evolving && history.length > 0 && (
        <details className="memory-row__history" data-testid="skill-history">
          <summary>{t('skills.history', { count: history.length })}</summary>
          <ul>
            {[...history].reverse().map((v) => (
              <li key={v.version}>
                <span className="memory-row__meta">{t('skills.history.item', { version: v.version, date: format.date(v.at) })}</span>
                <pre className="skill-row__text">{readText(v.instructions)}</pre>
                <button type="button" className="memory-link" onClick={() => evolving.onRestore(v.version)} data-testid="skill-history-restore">
                  {t('skills.history.restore')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {open && <pre className="skill-row__text" data-testid="skill-text">{text}</pre>}
      <div className="memory-row__actions">
        {confirming ? (
          <>
            <span className="memory-row__warn">{t('skills.delete.confirm')}</span>
            <button type="button" className="memory-button is-danger" onClick={props.onRemove} data-testid="skill-delete-confirm">
              {t('memory.delete')}
            </button>
            <button type="button" className="memory-button" onClick={() => setConfirming(false)}>
              {t('memory.edit.cancel')}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="memory-button" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="skill-show">
              {t(open ? 'skills.hide' : 'skills.show')}
            </button>
            {evolving && skill.standing === 'trial' && (
              <button type="button" className="memory-button" onClick={evolving.onKeep} data-testid="skill-keep">
                {t('skills.keep')}
              </button>
            )}
            {evolving && (
              <button type="button" className="memory-button" onClick={evolving.onPutAway} data-testid="skill-put-away">
                {t('skills.putAway')}
              </button>
            )}
            {props.editable && (
              <button type="button" className="memory-button" onClick={props.onEdit} data-testid="skill-edit">
                {t('memory.edit')}
              </button>
            )}
            {props.onShare && !sharedCurrent && (
              <button type="button" className="memory-button" onClick={props.onShare} data-testid="skill-share">
                {t(props.shared ? 'skills.shareUpdate' : 'skills.share')}
              </button>
            )}
            <button type="button" className="memory-button" onClick={() => download(skill.name, text)} data-testid="skill-export">
              {t('skills.export')}
            </button>
            {props.editable && (
              <button type="button" className="memory-button" onClick={() => setConfirming(true)} data-testid="skill-delete">
                {t('memory.delete')}
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function BuiltinRow({ skill }: { readonly skill: BuiltinSkill }): React.ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  return (
    <li className="memory-row" data-testid="skill-builtin">
      <p className="memory-row__text">
        <strong>{t(`conversation.skill.${skill.key}.name` as MessageKey)}</strong>
        {` — ${t(`conversation.skill.${skill.key}.summary` as MessageKey)}`}
      </p>
      <p className="memory-row__meta">
        <span>{t('skills.command', { command: skill.command })}</span>
        {skill.courseOnly && <span>{t('skills.courseOnly')}</span>}
      </p>
      {open && <BuiltinInstructions skill={skill} />}
      <div className="memory-row__actions">
        <button type="button" className="memory-button" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {t(open ? 'skills.hide' : 'skills.show')}
        </button>
      </div>
    </li>
  );
}

/**
 * A built-in skill's instructions in the interface language. The model
 * is sent the English original, so where they differ it is shown too.
 */
function BuiltinInstructions({ skill }: { readonly skill: BuiltinSkill }): React.ReactElement {
  const { t } = useI18n();
  const shown = t(`conversation.skill.${skill.key}.instructions` as MessageKey);
  return (
    <>
      <pre className="skill-row__text" data-testid="skill-builtin-instructions">{shown}</pre>
      {shown !== skill.instructions && (
        <>
          <p className="memory-row__meta">{t('skills.builtin.original')}</p>
          <pre className="skill-row__text" lang="en" data-testid="skill-builtin-original">{skill.instructions}</pre>
        </>
      )}
    </>
  );
}
