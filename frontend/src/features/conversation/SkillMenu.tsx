/**
 * The `/` list (plan §5A.1): typing `/` in the message box lists the
 * skills — built in, mine, the team's, the class's — filtered by what
 * follows the slash. ↑ ↓ move, Enter or Tab picks, Esc closes. The
 * message box keeps focus throughout, so typing never stops.
 */

import React from 'react';
import type { SkillChoice } from '../../domain/skills';
import { useT, type MessageKey } from '../../shared/i18n';
import type { Translate } from '../../shared/i18n';

/** "Tidy up" is a command, not a stored skill. */
export const TIDY_CHOICE: SkillChoice = {
  id: 'command:tidy',
  origin: 'builtin',
  scope: 'builtin',
  builtinKey: null,
  name: null,
  summary: null,
  command: 'tidy',
  instructions: '',
};

export type SkillMenuChoice = SkillChoice;

export function skillName(t: Translate, choice: SkillChoice): string {
  if (choice === TIDY_CHOICE || choice.id === TIDY_CHOICE.id) return t('conversation.skill.tidy.name');
  if (choice.builtinKey) return t(`conversation.skill.${choice.builtinKey}.name` as MessageKey);
  return choice.name ?? choice.command;
}

export function skillSummary(t: Translate, choice: SkillChoice): string {
  if (choice.id === TIDY_CHOICE.id) return t('conversation.skill.tidy.summary');
  if (choice.builtinKey) return t(`conversation.skill.${choice.builtinKey}.summary` as MessageKey);
  return choice.summary ?? '';
}

const GROUP_LABEL: Record<SkillChoice['scope'] | 'trial' | 'seldom', MessageKey> = {
  builtin: 'conversation.skill.group.builtin',
  personal: 'conversation.skill.group.personal',
  team: 'conversation.skill.group.team',
  class: 'conversation.skill.group.class',
  trial: 'conversation.skill.group.trial',
  seldom: 'conversation.skill.group.seldom',
};

export function matchSkills(t: Translate, skills: readonly SkillChoice[], query: string): SkillChoice[] {
  const q = query.trim().toLowerCase();
  const all = [TIDY_CHOICE, ...skills];
  if (!q) return all;
  return all.filter((s) => s.command.startsWith(q) || skillName(t, s).toLowerCase().includes(q) || skillSummary(t, s).toLowerCase().includes(q));
}

export interface SkillMenuProps {
  readonly query: string;
  readonly skills: readonly SkillChoice[];
  readonly onPick: (choice: SkillChoice) => void;
  readonly onClose: () => void;
  readonly inputRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Open the page where skills are written and changed. */
  readonly onManage?: () => void;
}

export function SkillMenu(props: SkillMenuProps): React.ReactElement {
  const t = useT();
  const matches = matchSkills(t, props.skills, props.query);
  const [active, setActive] = React.useState(0);
  React.useEffect(() => setActive(0), [props.query]);
  const latest = React.useRef({ matches, active, props });
  latest.current = { matches, active, props };

  React.useEffect(() => {
    const input = props.inputRef.current;
    if (!input) return;
    const onKey = (e: KeyboardEvent): void => {
      const { matches: list, active: index, props: p } = latest.current;
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (list.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        setActive((index + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
      } else if ((e.key === 'Enter' || e.key === 'Tab') && list[index]) {
        e.preventDefault();
        e.stopPropagation();
        p.onPick(list[index]!);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        p.onClose();
      }
    };
    input.addEventListener('keydown', onKey);
    return () => input.removeEventListener('keydown', onKey);
  }, [props.inputRef]);

  let lastGroup: keyof typeof GROUP_LABEL | null = null;
  return (
    <div className="conversation-skills" data-testid="conversation-skill-menu">
      <p className="conversation-skills__title">{t('conversation.skill.menu')}</p>
      <ul id="conversation-skill-menu" role="listbox" aria-label={t('conversation.skill.menu')}>
        {matches.length === 0 && (
          <li className="conversation-skills__none" role="option" aria-disabled="true" aria-selected="false">
            {t('conversation.skill.none', { query: props.query })}
          </li>
        )}
        {matches.map((s, i) => {
          const group = s.group ?? s.scope;
          const heading = group !== lastGroup ? GROUP_LABEL[group] : null;
          lastGroup = group;
          return (
            <React.Fragment key={s.id}>
              {heading && (
                <li role="presentation" className="conversation-skills__group">
                  {t(heading)}
                </li>
              )}
              <li
                role="option"
                aria-selected={i === active}
                className={`conversation-skills__item${i === active ? ' is-active' : ''}`}
                onMouseDown={(e) => {
                  // Keep focus in the message box.
                  e.preventDefault();
                  props.onPick(s);
                }}
                onMouseEnter={() => setActive(i)}
                data-testid="conversation-skill-option"
              >
                <span className="conversation-skills__name">
                  <kbd>/{s.command}</kbd> {skillName(t, s)}
                  {s.group === 'trial' && <span className="conversation-skills__tag">{t('conversation.skill.trial')}</span>}
                </span>
                <span className="conversation-skills__summary">{skillSummary(t, s)}</span>
              </li>
            </React.Fragment>
          );
        })}
      </ul>
      {props.onManage && (
        <button
          type="button"
          className="conversation-skills__manage"
          onMouseDown={(e) => {
            e.preventDefault();
            props.onManage?.();
          }}
          data-testid="conversation-skill-manage"
        >
          {t('conversation.skill.manage')}
        </button>
      )}
    </div>
  );
}
