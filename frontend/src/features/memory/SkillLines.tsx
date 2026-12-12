/**
 * Skills, drawn (memory report §4.6): each skill as a line of its
 * versions — the earlier ones, the one in use, and a new wording being
 * tried against it — with which version was shared with the project and
 * how often each was used. Only describes; changes happen in the list.
 */

import React from 'react';
import type { SkillUseEntry, SkillUseIndex } from '../../application/memory/skillUse';
import { lastUsed } from '../../application/memory/skillUse';
import { isSeldomUsed } from '../../application/memory/skillEvolution';
import type { Skill } from '../../domain/conversation';
import { readText } from '../../domain/text';
import { useI18n, type MessageKey } from '../../shared/i18n';

interface Point {
  readonly key: string;
  readonly kind: 'old' | 'current' | 'trying';
  readonly version: number;
  readonly at: string;
  readonly words: string;
  /** For the wording being tried: what it adds, and why. */
  readonly added?: { readonly added: string; readonly why: string };
}

/** A skill's versions, oldest first, then the one being tried. */
export function skillPoints(skill: Skill): Point[] {
  const points: Point[] = (skill.history ?? [])
    .filter((v) => v.version < skill.version)
    .map((v) => ({ key: `v${v.version}`, kind: 'old', version: v.version, at: v.at, words: readText(v.instructions) }));
  points.push({ key: `v${skill.version}`, kind: 'current', version: skill.version, at: skill.updatedAt, words: readText(skill.instructions) });
  if (skill.challenger) {
    points.push({
      key: 'trying',
      kind: 'trying',
      version: skill.version + 1,
      at: skill.challenger.startedAt,
      words: readText(skill.challenger.instructions),
      added: { added: skill.challenger.added, why: skill.challenger.why },
    });
  }
  return points;
}

const ORIGIN: Record<Skill['origin'], MessageKey> = {
  own: 'skills.origin.own',
  distilled: 'skills.origin.distilled',
  shared: 'skills.origin.shared',
  tidied: 'skills.origin.tidied',
  builtin: 'skills.origin.own',
};

export function SkillLines(props: {
  readonly skills: readonly Skill[];
  readonly use: SkillUseIndex;
  /** Copies in the project, to show which version was shared. */
  readonly sharedCopies?: readonly Skill[];
  readonly onShowInList: (skillId: string) => void;
  readonly testId: string;
}): React.ReactElement {
  const { t, format } = useI18n();
  const [chosen, setChosen] = React.useState<{ skillId: string; key: string } | null>(null);
  const now = Date.now();
  return (
    <ul className="skill-lines" aria-label={t('skills.map.label')} data-testid={props.testId}>
      {props.skills.map((skill) => {
        const uses = props.use[skill.id] ?? [];
        const points = skillPoints(skill);
        const shared = props.sharedCopies?.find((s) => s.sharedFrom?.skillId === skill.id)?.sharedFrom?.version ?? null;
        const seldom = isSeldomUsed(skill, uses, now);
        const picked = chosen?.skillId === skill.id ? points.find((p) => p.key === chosen.key) ?? null : null;
        const last = lastUsed(uses);
        return (
          <li key={skill.id} className={`skill-line${seldom ? ' is-seldom' : ''}`} data-testid="skill-line">
            <div className="skill-line__head">
              <strong>{skill.name}</strong>
              <span className="skill-line__tag">{t(ORIGIN[skill.origin], { name: '' })}</span>
              {skill.standing === 'trial' && <span className="skill-line__tag">{t('skills.map.trialTag')}</span>}
              {seldom && <span className="skill-line__tag">{t('skills.map.seldom')}</span>}
            </div>
            <ol className="skill-line__versions">
              {points.map((p) => (
                <li key={p.key} className={`skill-line__point is-${p.kind}${shared === p.version ? ' is-shared' : ''}`}>
                  <button
                    type="button"
                    aria-pressed={picked?.key === p.key}
                    onClick={() => setChosen((c) => (c?.skillId === skill.id && c.key === p.key ? null : { skillId: skill.id, key: p.key }))}
                    data-testid={`skill-point-${p.kind}`}
                  >
                    <span className="skill-line__dot" aria-hidden />
                    <span className="skill-line__label">
                      {p.kind === 'trying' ? t('skills.map.trying') : t('skills.version', { version: p.version })}
                      {p.kind === 'current' ? ` · ${t('skills.map.current')}` : ''}
                    </span>
                    {shared === p.version && <span className="skill-line__shared">{t('skills.map.shared')}</span>}
                  </button>
                </li>
              ))}
            </ol>
            <p className="skill-line__meta">
              {uses.length > 0 && last !== null
                ? t('skills.map.uses', { count: uses.length, date: format.date(new Date(last).toISOString()) })
                : t('skills.map.neverUsed')}
              {skill.challenger && ` · ${t('skills.map.contest', contest(uses, skill.challenger.startedAt))}`}
            </p>
            {picked && (
              <div className="skill-line__detail" data-testid="skill-line-detail">
                <p className="skill-line__when">
                  {picked.kind === 'trying' ? t('skills.map.tryingSince', { date: format.date(picked.at) }) : t('skills.map.versionAt', { version: picked.version, date: format.date(picked.at) })}
                </p>
                {picked.added && <p>{t('skills.map.added', { added: picked.added.added, why: picked.added.why })}</p>}
                <p className="skill-line__words">{picked.words}</p>
                <button type="button" className="memory-button" onClick={() => props.onShowInList(skill.id)} data-testid="skill-line-edit">
                  {t('memory.map.edit')}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function contest(uses: readonly SkillUseEntry[], since: string): { trying: number; current: number } {
  const from = Date.parse(since);
  const recent = uses.filter((u) => u.at >= from);
  return { trying: recent.filter((u) => u.arm === 'trying').length, current: recent.filter((u) => u.arm === 'current').length };
}
