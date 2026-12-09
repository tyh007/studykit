/**
 * StudyKit v0.6 S5 — how the AI answers in a course (D1, D2; 2026-12-08).
 *
 * Four ways, picked by each person for themselves: answer directly (the
 * default), give a hint first, give only an outline, or ask me questions
 * on it. A person's choice stays on their device. The course's owner (the
 * teacher) may set the course's default, and whether students may change
 * it; that is the only rule here, and only a teacher makes it.
 *
 * The AI still only answers what is asked: the style changes how it
 * answers, never whether it speaks, and it does not grade.
 */

import { ANSWER_STYLES, courseSettingIdFor, type AnswerStyle, type CourseSetting } from '../../domain/conversation';
import { newEntityMeta, touchMeta, type EntityContainer } from '../../domain/entityMeta';
import { now, type BoardDeps } from '../board/boardUseCases';

export { ANSWER_STYLES, type AnswerStyle };

/** What the model is told, per style (sent in English, like every prompt). */
export const ANSWER_STYLE_PROMPT: Readonly<Record<AnswerStyle, string>> = {
  direct: '',
  hint: 'How to answer here: give a hint that points the way (a question to ask oneself, where in the material to look), not the full answer. Give the full answer if they then ask for it.',
  outline: 'How to answer here: answer as a short outline of the main points only, a few lines, without the full explanation.',
  quiz: 'How to answer here: instead of explaining, ask them one or two short questions on what they asked about, from the material, and wait. Do not mark or grade their replies unless they ask you to check them.',
};

export async function setCourseAnswerStyle(
  deps: BoardDeps,
  container: EntityContainer,
  input: { readonly answerStyle: AnswerStyle; readonly studentsMayChange: boolean },
): Promise<CourseSetting> {
  if (deps.actor.kind !== 'user') throw new Error('Only a person sets the course default.');
  return deps.repository.transact(container, (tx) => {
    const id = courseSettingIdFor(container);
    const stamp = now(deps);
    const before = tx.get('course_setting', id);
    const next: CourseSetting = {
      ...(before ? touchMeta(before, deps.actor, stamp) : newEntityMeta({ id, container, actor: deps.actor, now: stamp })),
      answerStyle: input.answerStyle,
      studentsMayChange: input.studentsMayChange,
    };
    tx.save('course_setting', next);
    return next;
  });
}

/**
 * The style used: the teacher's default when students may not change it
 * (the teacher themself always chooses); otherwise my own choice, else
 * the course default, else answering directly.
 */
export function answerStyleFor(setting: CourseSetting | null, mine: AnswerStyle | null, teacher: boolean): { style: AnswerStyle; fixed: boolean } {
  if (setting && !setting.studentsMayChange && !teacher) return { style: setting.answerStyle, fixed: true };
  return { style: mine ?? setting?.answerStyle ?? 'direct', fixed: false };
}

// ---------------------------------------------------------------------------
// My own choice, per course, on this device
// ---------------------------------------------------------------------------

const KEY = 'studykit.answerStyle.v1:';
const listeners = new Set<() => void>();

export function myAnswerStyle(userId: string, courseId: string): AnswerStyle | null {
  try {
    const v = localStorage.getItem(`${KEY}${userId}:${courseId}`);
    return (ANSWER_STYLES as readonly string[]).includes(v ?? '') ? (v as AnswerStyle) : null;
  } catch {
    return null;
  }
}

export function setMyAnswerStyle(userId: string, courseId: string, style: AnswerStyle): void {
  try {
    localStorage.setItem(`${KEY}${userId}:${courseId}`, style);
  } catch {
    // Private mode: lasts for this page only.
  }
  for (const l of listeners) l();
}

export function subscribeAnswerStyle(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
