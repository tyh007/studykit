/**
 * StudyKit v0.6 — built-in skills (plan §4.4, §5A.1)
 *
 * The v0.5 "challenge" roles become skills invoked with `/` in the
 * conversation, plus systematic-review screening. Built-in skills are
 * part of the app, not records: they are never stored, synced or
 * edited, and their ids start with `builtin:` so a stored skill can
 * never take one's place. Their names and summaries are interface copy
 * (`conversation.skill.<key>.*`); the instructions are what the model
 * is sent and stay in English, like every other prompt.
 */

import type { ShareScope, Skill, SkillOrigin, SkillParam } from './conversation';
import { readText } from './text';

export const BUILTIN_SKILL_KEYS = ['skeptic', 'methods', 'outsider', 'examiner', 'screening'] as const;
export type BuiltinSkillKey = (typeof BUILTIN_SKILL_KEYS)[number];

export interface BuiltinSkill {
  readonly id: `builtin:${BuiltinSkillKey}`;
  readonly key: BuiltinSkillKey;
  /** What `/` matches on, besides the localised name. */
  readonly command: string;
  readonly instructions: string;
  readonly params: readonly SkillParam[];
  readonly origin: 'builtin';
  readonly version: number;
}

const builtin = (key: BuiltinSkillKey, command: string, instructions: string, params: readonly SkillParam[] = []): BuiltinSkill => ({
  id: `builtin:${key}`,
  key,
  command,
  instructions,
  params,
  origin: 'builtin',
  version: 1,
});

export const BUILTIN_SKILLS: readonly BuiltinSkill[] = [
  builtin(
    'skeptic',
    'skeptic',
    'Speak as a skeptic. Doubt the strongest-looking claim in what you were given. Offer one concrete counterexample or alternative explanation, then ask one question back.',
  ),
  builtin(
    'methods',
    'methods',
    'Speak as a methods reviewer. Look at how the evidence was produced. Name one design, sample or measurement problem that would weaken it, then ask one question back.',
  ),
  builtin(
    'outsider',
    'reader',
    'Speak as a smart reader from another field. Point to one step that is unclear, or assumed without being said, then ask one question back.',
  ),
  builtin(
    'examiner',
    'examiner',
    'Speak as a second examiner at a thesis defence. Name the one question you would ask that the argument cannot yet answer.',
  ),
  builtin(
    'screening',
    'screen',
    [
      'Screen sources for a systematic review. For each source you were given, say Include, Exclude or Unsure,',
      'with the one inclusion criterion that decides it. Do not guess what a source says beyond its title, abstract and excerpts.',
      'If the criteria were not given, ask for them first instead of screening.',
    ].join(' '),
    [{ key: 'criteria', label: 'Inclusion criteria', required: false, defaultValue: null }],
  ),
];

export function isBuiltinSkillId(id: string): id is BuiltinSkill['id'] {
  return BUILTIN_SKILLS.some((s) => s.id === id);
}

export function builtinSkill(id: string): BuiltinSkill | null {
  return BUILTIN_SKILLS.find((s) => s.id === id) ?? null;
}

/** One entry in the `/` list: a built-in skill or a stored one. */
export interface SkillChoice {
  readonly id: string;
  readonly origin: SkillOrigin;
  readonly scope: ShareScope | 'builtin';
  /** Built-in: the copy key; stored: the name itself. */
  readonly builtinKey: BuiltinSkillKey | null;
  readonly name: string | null;
  readonly summary: string | null;
  readonly command: string;
  readonly instructions: string;
}

const commandFor = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .slice(0, 40);

/** Built-in first, then mine, the team's or class's; stored ones as stored. */
export function skillChoices(stored: readonly Skill[]): SkillChoice[] {
  const order: Record<ShareScope, number> = { personal: 0, team: 1, class: 2 };
  return [
    ...BUILTIN_SKILLS.map(
      (s): SkillChoice => ({
        id: s.id,
        origin: 'builtin',
        scope: 'builtin',
        builtinKey: s.key,
        name: null,
        summary: null,
        command: s.command,
        instructions: s.instructions,
      }),
    ),
    ...[...stored]
      .sort((a, b) => order[a.scope] - order[b.scope] || a.name.localeCompare(b.name))
      .map(
        (s): SkillChoice => ({
          id: s.id,
          origin: s.origin,
          scope: s.scope,
          builtinKey: null,
          name: s.name,
          summary: s.summary,
          command: commandFor(s.name),
          instructions: readText(s.instructions),
        }),
      ),
  ];
}

/** The plain-text export of a skill (§7.7: skills export as plain text). */
export function skillAsText(skill: { name: string; summary: string; instructions: string; version: number }): string {
  return [`# ${skill.name}`, '', skill.summary, '', `Version ${skill.version}`, '', skill.instructions.trim(), ''].join('\n');
}
