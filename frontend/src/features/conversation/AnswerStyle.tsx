/**
 * v0.6 S5 (D1, D2) — in a course, how the AI answers: a choice next to
 * "Ask AI". The course's owner (the teacher) may also set the course's
 * default and whether students may change it.
 */

import React from 'react';
import { ANSWER_STYLES, type AnswerStyle } from '../../application/study/answerStyle';
import type { CourseSetting } from '../../domain/conversation';
import { useT, type MessageKey } from '../../shared/i18n';

const LABEL: Record<AnswerStyle, MessageKey> = {
  direct: 'conversation.style.direct',
  hint: 'conversation.style.hint',
  outline: 'conversation.style.outline',
  quiz: 'conversation.style.quiz',
};

export interface AnswerStyleProps {
  readonly style: AnswerStyle;
  /** Set by the teacher; students cannot change it. */
  readonly fixed: boolean;
  readonly onChange: (style: AnswerStyle) => void;
  /** Present for the course's owner in a shared course. */
  readonly course?: {
    readonly setting: CourseSetting | null;
    readonly onSave: (input: { answerStyle: AnswerStyle; studentsMayChange: boolean }) => Promise<void>;
  };
}

export function AnswerStyleChoice(props: AnswerStyleProps): React.ReactElement {
  const t = useT();
  return (
    <div className="conversation-style" data-testid="conversation-answer-style">
      <label className="conversation-style__mine">
        <span>{t('conversation.style.label')}</span>
        <select value={props.style} disabled={props.fixed} onChange={(e) => props.onChange(e.target.value as AnswerStyle)} data-testid="conversation-answer-style-select">
          {ANSWER_STYLES.map((s) => (
            <option key={s} value={s}>
              {t(LABEL[s])}
            </option>
          ))}
        </select>
      </label>
      {props.fixed && <span className="conversation-style__note">{t('conversation.style.fixed')}</span>}
      {props.course && <CourseDefault {...props.course} />}
    </div>
  );
}

function CourseDefault(props: NonNullable<AnswerStyleProps['course']>): React.ReactElement {
  const t = useT();
  const [style, setStyle] = React.useState<AnswerStyle>(props.setting?.answerStyle ?? 'direct');
  const [mayChange, setMayChange] = React.useState(props.setting?.studentsMayChange ?? true);
  const [saved, setSaved] = React.useState(false);
  React.useEffect(() => {
    setStyle(props.setting?.answerStyle ?? 'direct');
    setMayChange(props.setting?.studentsMayChange ?? true);
  }, [props.setting]);
  return (
    <details className="conversation-style__course" data-testid="conversation-course-style">
      <summary>{t('conversation.style.course')}</summary>
      <p className="conversation-style__note">{t('conversation.style.courseHint')}</p>
      <select value={style} onChange={(e) => setStyle(e.target.value as AnswerStyle)} aria-label={t('conversation.style.course')} data-testid="conversation-course-style-select">
        {ANSWER_STYLES.map((s) => (
          <option key={s} value={s}>
            {t(LABEL[s])}
          </option>
        ))}
      </select>
      <label className="conversation-style__check">
        <input type="checkbox" checked={mayChange} onChange={(e) => setMayChange(e.target.checked)} data-testid="conversation-course-style-free" />
        {t('conversation.style.studentsMayChange')}
      </label>
      <button
        type="button"
        className="conversation-button"
        onClick={() => {
          setSaved(false);
          void props.onSave({ answerStyle: style, studentsMayChange: mayChange }).then(() => setSaved(true));
        }}
        data-testid="conversation-course-style-save"
      >
        {t('conversation.style.save')}
      </button>
      {saved && <span className="conversation-style__note" role="status">{t('conversation.style.saved')}</span>}
    </details>
  );
}
