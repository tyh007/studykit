/**
 * StudyKit v0.6 S1/S4 — courses made before courses became boards.
 *
 * Listed under the courses (only when there are any not yet brought
 * across). Opening one brings it across to a course board first, and
 * then opens that board; old links to a course do the same
 * (`BringCourseAcross`). The old records are left as they were.
 */

import React from 'react';
import { useT } from '../../shared/i18n';
import { getDataApi } from '../../application/dataApi';
import { courseProjectIdFor } from '../../application/study/migrateOldCourse';
import { useResearchDeps } from '../research/researchContext';
import { useBringCourseAcross } from '../../app/v04/oldCourses';
import type { Module } from '../../types';
import './study.css';

export interface OlderCoursesProps {
  /** Open the course board once the course is there. */
  readonly onOpenCourse: (projectId: string) => void;
}

export function OlderCourses(props: OlderCoursesProps): React.ReactElement | null {
  const t = useT();
  const research = useResearchDeps();
  const bring = useBringCourseAcross();
  const [courses, setCourses] = React.useState<readonly Module[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list = await getDataApi().modules.list();
      const left: Module[] = [];
      for (const m of list) {
        if (!(await research.repository.getProject(courseProjectIdFor(m.id)))) left.push(m);
      }
      if (!cancelled) setCourses(left);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [research.repository]);
  if (courses.length === 0) return null;
  const open = async (course: Module) => {
    if (!bring || busy) return;
    setBusy(course.id);
    setFailed(null);
    try {
      const report = await bring(course);
      props.onOpenCourse(report.projectId);
    } catch {
      setFailed(course.id);
      setBusy(null);
    }
  };
  return (
    <section className="v04-older-courses" aria-label={t('courses.older.title')} data-testid="older-courses">
      <h2 className="v04-older-courses__title">{t('courses.older.title')}</h2>
      <p className="v04-older-courses__lede">{t('courses.older.lede')}</p>
      <ul className="v04-older-courses__list">
        {courses.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="v04-older-courses__row"
              disabled={!bring || busy !== null}
              aria-busy={busy === c.id}
              onClick={() => void open(c)}
              data-testid="older-course"
            >
              <span>{c.title}</span>
              {busy === c.id && <span className="v04-older-courses__state">{t('courses.older.moving')}</span>}
              {failed === c.id && <span className="v04-older-courses__state" role="alert">{t('courses.older.failed')}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * An old course's address (its page, a lecture, its review): bring the
 * course across, then open its board in place of the old page.
 */
export function BringCourseAcross(props: { readonly moduleId: string; readonly onOpen: (projectId: string) => void }): React.ReactElement {
  const t = useT();
  const research = useResearchDeps();
  const bring = useBringCourseAcross();
  const [failed, setFailed] = React.useState(false);
  const { moduleId, onOpen } = props;
  React.useEffect(() => {
    if (!bring) return;
    let cancelled = false;
    void (async () => {
      const projectId = courseProjectIdFor(moduleId);
      if (!(await research.repository.getProject(projectId))) {
        const course = (await getDataApi().modules.list()).find((m) => m.id === moduleId);
        if (!course) throw new Error('no such course');
        await bring(course);
      }
      if (!cancelled) onOpen(projectId);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [bring, moduleId, onOpen, research.repository]);
  return (
    <p className="project-loading" role={failed ? 'alert' : 'status'} data-testid="bring-course-across">
      {failed ? t('courses.older.failed') : t('courses.older.moving')}
    </p>
  );
}
