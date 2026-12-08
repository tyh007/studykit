/**
 * StudyKit v0.4 — `app/v04/studyRouter` (composition root)
 *
 * A small surface that picks the right Study component for
 * the current `AppLocation`. Mounted inside the v04 shell
 * when the `v04Study` flag is on; returns `null` when off so
 * the legacy Study (v0.3) is unaffected.
 *
 * The router is *intentionally* minimal: it is a one-file
 * switch over the location's `surface` field. Adding a new
 * Study surface means (a) add the `SurfaceKind` to
 * `domain/workspace.ts`, (b) add a `case` here. We do not
 * reach for a real router library — the location is a
 * discriminated union, and the surface tree is shallow.
 */

import React from 'react';
import { isFeatureEnabled } from '../feature-flags';
import { useLocation, locationStore } from './locationStore';
import { makeAppLocation } from '../../domain/workspace';
import type { ContainerRef } from '../../domain/workspace';
import { useStore } from '../../store/useStore';
import { isCourseBoardLocation, isWorkbenchEnabled, workbenchLocation } from './workbenchRoutes';

const StudyHome = React.lazy(() => import('../../features/study/StudyHome').then((module) => ({ default: module.StudyHome })));
// v0.6 S1: a course is a project of kind "course": the courses list is the
// projects list, and a course opens on its board.
const ResearchHome = React.lazy(() => import('../../features/research/ResearchHome').then((module) => ({ default: module.ResearchHome })));
const ProjectView = React.lazy(() => import('./ProjectView').then((module) => ({ default: module.ProjectView })));
const OlderCourses = React.lazy(() => import('../../features/study/OlderCourses').then((module) => ({ default: module.OlderCourses })));
const BringCourseAcross = React.lazy(() => import('../../features/study/OlderCourses').then((module) => ({ default: module.BringCourseAcross })));

function openCourseBoard(projectId: string): void {
  locationStore.push(workbenchLocation(projectId, null, 'course'));
}

function replaceWithCourseBoard(projectId: string): void {
  locationStore.replace(workbenchLocation(projectId, null, 'course'));
}

/** v0.6 S4: the old course pages are gone; their addresses bring the course across. */
function oldCourseId(location: ReturnType<typeof useLocation>): string | null {
  if (location.surface === 'course' || location.surface === 'lecture' || location.surface === 'study-canvas') return location.container?.id ?? null;
  if (location.surface === 'review') return location.params?.['containerId'] ?? null;
  return null;
}
const CourseHome = React.lazy(() => import('../../features/study/CourseHome').then((module) => ({ default: module.CourseHome })));
const ReviewWorkspace = React.lazy(() => import('../../features/study/ReviewWorkspace').then((module) => ({ default: module.ReviewWorkspace })));

function openLecture(courseId: string, lectureId: string, questionId?: string): void {
  // Lecture Focus is the only remaining v0.3 leaf. Keep its narrow
  // selection contract in sync before changing the canonical location.
  const legacyStore = useStore.getState();
  legacyStore.selectModule(courseId);
  legacyStore.selectLecture(lectureId);

  const container: ContainerRef = {
    workspaceId: null,
    mode: 'study',
    kind: 'course',
    id: courseId,
  };
  locationStore.push(
    makeAppLocation({
      mode: 'study',
      surface: 'lecture',
      container,
      surfaceId: lectureId,
      ...(questionId ? { params: { questionId } } : {}),
    }),
  );
}

/**
 * A lecture's address opened directly (a reload, a link): the lecture
 * view still reads its selection from the v0.3 store, so set it from the
 * address. Before, a reload showed the "welcome" page instead.
 */
export function useLectureFromLocation(location: ReturnType<typeof useLocation>): void {
  const courseId = location.mode === 'study' && location.surface === 'lecture' ? location.container?.id ?? null : null;
  const lectureId = courseId ? location.surfaceId ?? null : null;
  React.useEffect(() => {
    if (!courseId || !lectureId) return;
    const store = useStore.getState();
    if (store.selectedModuleId !== courseId) store.selectModule(courseId);
    if (useStore.getState().selectedLectureId !== lectureId) useStore.getState().selectLecture(lectureId);
  }, [courseId, lectureId]);
}

export function StudyRouter(): React.ReactElement | null {
  const flagOn = isFeatureEnabled('v04Study');
  const location = useLocation();
  useLectureFromLocation(location);
  if (!flagOn) return null;
  if (location.mode !== 'study') return null;

  // v0.6 S1: a course's board.
  if (isCourseBoardLocation(location) && location.container) {
    return <ProjectView projectId={location.container.id} />;
  }

  // v0.6 S1: courses are listed like projects; older courses below, until they are brought across.
  if (location.surface === 'study-home' && isWorkbenchEnabled()) {
    return (
      <ResearchHome
        space="course"
        initialAddOpen={location.params?.add === '1'}
        onOpenProject={openCourseBoard}
        footer={<OlderCourses onOpenCourse={openCourseBoard} />}
      />
    );
  }

  if (isWorkbenchEnabled()) {
    const moduleId = oldCourseId(location);
    if (moduleId) return <BringCourseAcross key={moduleId} moduleId={moduleId} onOpen={replaceWithCourseBoard} />;
    // The review across old courses: each course has its own now.
    if (location.surface === 'review') {
      locationStore.replace(makeAppLocation({ mode: 'study', surface: 'study-home' }));
      return null;
    }
  }

  // study-home (no container) — top-level Study Home.
  if (location.surface === 'study-home') {
    return (
      <StudyHome
        initialAddOpen={location.params?.add === '1'}
        onOpenCourse={(courseId) => {
          const container: ContainerRef = {
            workspaceId: null,
            mode: 'study',
            kind: 'course',
            id: courseId,
          };
          locationStore.push(
            makeAppLocation({ mode: 'study', surface: 'course', container }),
          );
        }}
        onResumeQuestion={(input) => {
          openLecture(input.courseId, input.lectureId, input.questionId);
        }}
        onOpenReview={() => {
          locationStore.push(makeAppLocation({ mode: 'study', surface: 'review' }));
        }}
      />
    );
  }

  // course (container required) — Course Home.
  // The old Study canvas was removed in v0.6; old links open the course.
  if ((location.surface === 'course' || location.surface === 'study-canvas') && location.container) {
    return (
      <CourseHome
        courseId={location.container.id}
        initialAddOpen={location.params?.add === '1'}
        onOpenLecture={(input) => {
          openLecture(input.courseId, input.lectureId, input.questionId);
        }}
        onOpenReview={() => {
          const initial = location.container;
          if (!initial) {
            locationStore.push(makeAppLocation({ mode: 'study', surface: 'review' }));
            return;
          }
          const params: Record<string, string> = { containerId: initial.id };
          locationStore.push(
            makeAppLocation({ mode: 'study', surface: 'review', params }),
          );
        }}
      />
    );
  }

  // review (Review workspace) — optionally pre-select a
  // course / question from the URL params.
  if (location.surface === 'review') {
    const params = location.params ?? {};
    return (
      <ReviewWorkspace
        {...(params['containerId'] ? { initialContainerId: params['containerId'] } : {})}
        {...(params['questionId'] ? { initialQuestionId: params['questionId'] } : {})}
        onOpenLecture={(input) => {
          openLecture(input.courseId, input.lectureId, input.questionId);
        }}
        onExit={() => {
          locationStore.push(makeAppLocation({ mode: 'study', surface: 'study-home' }));
        }}
      />
    );
  }


  return null;
}
