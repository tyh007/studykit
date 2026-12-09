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

export const BUILTIN_SKILL_KEYS = ['skeptic', 'methods', 'outsider', 'examiner', 'screening', 'quiz', 'simpler'] as const;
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
  /** v0.6 S5: listed only in a course's conversation. */
  readonly courseOnly?: boolean;
}

const builtin = (key: BuiltinSkillKey, command: string, instructions: string, params: readonly SkillParam[] = [], courseOnly = false): BuiltinSkill => ({
  id: `builtin:${key}`,
  key,
  command,
  instructions,
  params,
  origin: 'builtin',
  version: 1,
  ...(courseOnly ? { courseOnly: true } : {}),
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
  // v0.6 S5: two for studying, only where someone asks for them.
  builtin(
    'quiz',
    'quiz',
    'Ask the person up to three short questions on what they point to (or the cards given), from that material only, then wait for their answers. Check an answer only if they ask you to.',
    [],
    true,
  ),
  builtin(
    'simpler',
    'simpler',
    'Explain what the person points to again in simpler words, as to someone new to the subject: short sentences, one everyday example, no new terms.',
    [],
    true,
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
  /**
   * Memory P3: where it is listed under `/` — a trial skill the tidy-up
   * made (D12), or one not used for a long time. Absent: by its scope.
   */
  readonly group?: 'trial' | 'seldom';
}

const commandFor = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .slice(0, 40);

/**
 * Built-in first, then mine, my trial skills, the team's or class's, and
 * last the ones seldom used. Skills put away are not listed.
 */
export function skillChoices(stored: readonly Skill[], seldom: (skill: Skill) => boolean = () => false, options: { readonly course?: boolean } = {}): SkillChoice[] {
  const rank = (s: Skill): number => (seldom(s) ? 5 : s.standing === 'trial' ? 1 : { personal: 0, team: 2, class: 3 }[s.scope]);
  return [
    ...BUILTIN_SKILLS.filter((s) => !s.courseOnly || options.course).map(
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
      .filter((s) => !s.putAway)
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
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
          ...(seldom(s) ? { group: 'seldom' as const } : s.standing === 'trial' ? { group: 'trial' as const } : {}),
        }),
      ),
  ];
}

/**
 * The plain-text export of a skill (§7.7, ADR-005 §5): a small
 * front-matter header (name, summary, version, params), then the
 * instructions as written. Close to common agent-skill files, so it can
 * be read by people and by other tools.
 */
export function skillAsText(skill: {
  name: string;
  summary: string;
  instructions: string;
  version: number;
  params?: readonly SkillParam[];
}): string {
  const line = (v: string): string => v.replace(/\s+/g, ' ').trim();
  const head = ['---', `name: ${line(skill.name)}`, `description: ${line(skill.summary)}`, `version: ${skill.version}`];
  const params = skill.params ?? [];
  if (params.length > 0) {
    head.push('params:');
    for (const p of params) head.push(`  - ${line(p.key)}${p.required ? ' (required)' : ''}: ${line(p.label)}`);
  }
  head.push('---');
  return [...head, '', skill.instructions.trim(), ''].join('\n');
}

/**
 * Read a skill back from its plain-text export (or any text with the
 * same header). Without a header, the whole text is the instructions.
 */
export function skillFromText(text: string): { name: string; summary: string; instructions: string; params: SkillParam[] } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text.trimStart());
  if (!match) return { name: '', summary: '', instructions: text.trim(), params: [] };
  const fields = new Map<string, string>();
  const params: SkillParam[] = [];
  for (const raw of match[1]!.split(/\r?\n/)) {
    const param = /^\s+-\s*([^:(]+?)\s*(\(required\))?\s*:\s*(.*)$/.exec(raw);
    if (param) {
      params.push({ key: param[1]!.trim(), label: param[3]!.trim(), required: Boolean(param[2]), defaultValue: null });
      continue;
    }
    const at = raw.indexOf(':');
    if (at > 0) fields.set(raw.slice(0, at).trim().toLowerCase(), raw.slice(at + 1).trim());
  }
  return {
    name: fields.get('name') ?? '',
    summary: fields.get('description') ?? fields.get('summary') ?? '',
    instructions: match[2]!.trim(),
    params,
  };
}
