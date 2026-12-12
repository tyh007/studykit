/**
 * StudyKit v0.6 W6 — a project: its board, and the conversation beside it
 * (plan §8, ADR-005). This replaces the v0.5 workbench shell: no explorer,
 * no tabs, no bottom panel. Sources live in the board's drawer, the rest
 * is one ⌘K away, and what still needs a page of its own (the full
 * reader, writing, the source report, the research design, finding
 * papers, the project's details and members, a point's argument) opens
 * in place of the board, with one way back.
 *
 * The URL is the only state: the board, or the view opened over it
 * (`workbenchRoutes`). The board stays mounted under an open view, inert,
 * so going back is instant and keeps where you were.
 */

import React from 'react';
import { useWritingCollab } from './writingCollab';
import { WritingCollabContext } from '../../features/writing/collab';
import '../../features/research/research.css';
import './projectView.css';
import { locationStore, useLocation } from './locationStore';
import { makeAppLocation } from '../../domain/workspace';
import { decisionRef, disagreementRef, freeRef, knowledgeRef, type CanvasObjectRef } from '../../domain/canvas';
import type { SourceLink } from '../../domain/conversation';
import type { SkillDraft } from '../../features/memory/SkillsPage';
import { containerKey, userActor } from '../../domain/entityMeta';
import { useBoardRepository } from './boardWiring';
import { projectContainer } from '../../domain/workspace';
import { useResearchDeps } from '../../features/research/researchContext';
import {
  editorInputForLocation,
  isCanonicalProjectLocation,
  projectMessageLocation,
  workbenchLocation,
  type ProjectSpace,
  type ProjectViewInput,
} from './workbenchRoutes';
import { isCourseProject } from '../../domain/research';
import { openCapsule, setCapsuleOverride } from '../../features/ai/ui/openCapsule';
import { isDesktopRuntime } from '../../platforms/runtime';
import { useCurrentUserId } from '../../lib/auth';
import { useAiSync } from './useAiSync';
import { useThinkingSync } from './useThinkingSync';
import { thinkingAccess } from '../../application/research/thinkingSync';
import { ThinkingCollabProvider, type ThinkingCollab } from '../../features/research/thinkingCollab';
import { openDisagreement } from '../../application/research/disagreements';
import { boardTarget } from '../../features/board/boardBridge';
import type { BoardPlace } from '../../features/board/content';
import { Icon } from '../../components/ui/Icons';
import { PlacesMenu } from './PlacesMenu';
import { PaneSeparator, usePaneLayout, type PaneLayout, type PaneSpec } from '../../shared/layout';
import { useT, WordingProvider } from '../../shared/i18n';
import { BoardEditor } from './BoardEditor';
import { CONVERSATION_NARROW_QUERY, ConversationToggle } from './ConversationToggle';

const ConversationAside = React.lazy(() => import('./ConversationAside'));
const ProjectHome = React.lazy(() => import('../../features/research/ProjectHome').then((m) => ({ default: m.ProjectHome })));
const Sources = React.lazy(() => import('../../features/research/Sources').then((m) => ({ default: m.Sources })));
const Discovery = React.lazy(() => import('../../features/research/Discovery').then((m) => ({ default: m.Discovery })));
const ResearchReader = React.lazy(() => import('../../features/research/ResearchReader').then((m) => ({ default: m.ResearchReader })));
const EvidenceWorkspace = React.lazy(() => import('../../features/research/EvidenceWorkspace').then((m) => ({ default: m.EvidenceWorkspace })));
const ProvenanceReportView = React.lazy(() =>
  import('../../features/research/ProvenanceReportView').then((m) => ({ default: m.ProvenanceReportView })),
);
const AgentAccessView = React.lazy(() => import('../../features/research/AgentAccessView').then((m) => ({ default: m.AgentAccessView })));
const ArgumentEditor = React.lazy(() => import('../../features/research/ArgumentEditor').then((m) => ({ default: m.ArgumentEditor })));
const OutputWorkspace = React.lazy(() => import('../../features/research/OutputWorkspace').then((m) => ({ default: m.OutputWorkspace })));
const DesignWorkspace = React.lazy(() => import('../../features/research/DesignWorkspace').then((m) => ({ default: m.DesignWorkspace })));
const MemoryView = React.lazy(() => import('./MemoryViews').then((m) => ({ default: m.MemoryView })));
const SkillsView = React.lazy(() => import('./MemoryViews').then((m) => ({ default: m.SkillsView })));
const CourseReview = React.lazy(() => import('../../features/study/CourseReview').then((m) => ({ default: m.CourseReview })));
const TaskDetail = React.lazy(() => import('../../features/research/TaskDetail').then((m) => ({ default: m.TaskDetail })));

/** The conversation's width per device; whether it is open is kept with it. (The id predates W6.) */
export const CONVERSATION_PANE: PaneSpec = { id: 'workbench.aside', defaultWidth: 340, min: 260, max: 680, collapsible: true };
/** Below this the conversation floats over the board instead of taking a column. */
const FLOAT_QUERY = '(max-width: 1179px)';

interface ProjectIndex {
  readonly name: string;
  readonly question: string;
  readonly works: ReadonlyMap<string, string>;
  readonly outputs: ReadonlyMap<string, string>;
  readonly tasks: ReadonlyMap<string, string>;
  /** Looked up, and there is no such project here (deleted, or in another workspace). */
  readonly missing: boolean;
  /** A course (v0.6 S1); null until looked up. */
  readonly course: boolean | null;
}

const EMPTY_INDEX: ProjectIndex = { name: '', question: '', works: new Map(), outputs: new Map(), tasks: new Map(), missing: false, course: null };

/** What the project bar names: the project, and the title of what is open. */
function useProjectIndex(projectId: string): ProjectIndex {
  const { repository } = useResearchDeps();
  const [index, setIndex] = React.useState<ProjectIndex>(EMPTY_INDEX);
  React.useEffect(() => {
    let cancelled = false;
    const refresh = async (): Promise<void> => {
      const [project, works, outputs, tasks] = await Promise.all([
        repository.getProject(projectId),
        repository.listWorks({ projectId }),
        repository.listOutputs({ projectId }),
        repository.listTasks({ projectId }),
      ]);
      if (cancelled) return;
      setIndex({
        name: project?.name ?? '',
        question: project?.livingBrief ?? '',
        works: new Map(works.map((w) => [w.id, w.title])),
        outputs: new Map(outputs.map((o) => [o.id, o.title])),
        tasks: new Map(tasks.map((x) => [x.id, x.title])),
        missing: project === null,
        course: project ? isCourseProject(project) : null,
      });
    };
    void refresh().catch(() => undefined);
    const off = repository.subscribe(() => void refresh().catch(() => undefined));
    return () => {
      cancelled = true;
      off();
    };
  }, [projectId, repository]);
  return index;
}

function useMedia(query: string): boolean {
  const get = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = React.useState(get);
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = (): void => setMatches(mql.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, [query]);
  return matches;
}

export interface ProjectViewProps {
  readonly projectId: string;
}

export function ProjectView({ projectId }: ProjectViewProps): React.ReactElement {
  const t = useT();
  const location = useLocation();
  const view = editorInputForLocation(location);
  const index = useProjectIndex(projectId);
  const { repository } = useResearchDeps();
  // A course lives in Study (v0.6 S1): its URL, its words, and the list it goes back to.
  const space: ProjectSpace = (index.course ?? location.mode === 'study') ? 'course' : 'research';
  const course = space === 'course';

  // Older project links (a page, a v0.5 tab) become the project's own URL;
  // a course opened by a research link (or the other way) moves to its own place.
  React.useEffect(() => {
    const wrongPlace = index.course !== null && (location.mode === 'study') !== index.course;
    if (!isCanonicalProjectLocation(location) || wrongPlace) {
      locationStore.replace({ ...workbenchLocation(projectId, view, space), ...(location.params?.message && !view ? { params: { message: location.params.message } } : {}) });
    }
    // `view` is derived from `location`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, projectId, index.course]);

  const viewRef = React.useRef(view);
  viewRef.current = view;
  const spaceRef = React.useRef(space);
  spaceRef.current = space;
  const open = React.useCallback(
    (input: ProjectViewInput | null) => {
      if (!input && !viewRef.current) return;
      locationStore.push(workbenchLocation(projectId, input, spaceRef.current));
    },
    [projectId],
  );
  const allProjects = React.useCallback(
    () => locationStore.push(makeAppLocation(spaceRef.current === 'course' ? { mode: 'study', surface: 'study-home' } : { mode: 'research', surface: 'research-home' })),
    [],
  );
  const backToBoard = React.useCallback(() => open(null), [open]);
  /** Back to the board with this card in view (placed first if it is not there). */
  const bring = React.useCallback(
    (ref: CanvasObjectRef) => {
      open(null);
      const key = containerKey(projectContainer(null, projectId));
      // The board is mounted under any open view; it takes the card once it is shown again.
      window.setTimeout(() => boardTarget(key)?.bring(ref), 0);
    },
    [open, projectId],
  );

  // People: who is in the project, and their role (P5b / W3).
  const userId = useCurrentUserId();
  const userIdRef = React.useRef(userId);
  userIdRef.current = userId;
  const aiSync = useAiSync(projectId, userId);
  const access = thinkingAccess(aiSync.role);
  useThinkingSync({ projectId, userId, access, ...(aiSync.thinking ? { port: aiSync.thinking } : {}) });
  const thinkingCollab = React.useMemo<ThinkingCollab>(
    () => ({ access, hasMembers: aiSync.hasMembers, memberNames: aiSync.memberNames, role: aiSync.role }),
    [access, aiSync.hasMembers, aiSync.memberNames, aiSync.role],
  );

  // The conversation: open or not, and its width, kept per device.
  const [pane, setPane] = usePaneLayout(CONVERSATION_PANE);
  const floats = useMedia(FLOAT_QUERY);
  const conversationOpen = !pane.collapsed;
  // Floating over a narrow window, the conversation covers the board's right side (as in projectView.css).
  const boardCoveredRight = conversationOpen && floats ? Math.round(Math.min(window.innerWidth * 0.92, pane.width)) : 0;
  const setConversationOpen = React.useCallback(
    (next: boolean) => setPane({ width: pane.width, collapsed: !next }),
    [pane.width, setPane],
  );
  // Below 960 px the conversation starts closed, behind its button (plan §6).
  React.useEffect(() => {
    if (typeof window.matchMedia === 'function' && window.matchMedia(CONVERSATION_NARROW_QUERY).matches) {
      setPane({ width: pane.width, collapsed: true }, false);
    }
    // Only when the project opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  // The header's Ask and the app's ⌘K (outside the board) open the conversation.
  const setOpenRef = React.useRef(setConversationOpen);
  setOpenRef.current = setConversationOpen;
  React.useEffect(
    () =>
      setCapsuleOverride(() => {
        setOpenRef.current(true);
        window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('[data-testid="conversation-input"]')?.focus(), 0);
        return true;
      }),
    [],
  );

  // What ⌘K on the board can open (the old explorer's entries).
  const places = React.useMemo<readonly BoardPlace[]>(() => {
    if (course) {
      return [
        { id: 'library', icon: 'sources', label: t('course.place.library'), run: () => open({ kind: 'library', id: projectId }) },
        { id: 'memory', icon: 'ai', label: t('project.place.memory'), run: () => open({ kind: 'memory', id: projectId }) },
        { id: 'skills', icon: 'task', label: t('project.place.skills'), run: () => open({ kind: 'skills', id: projectId }) },
      ];
    }
    const list: BoardPlace[] = [
      { id: 'details', icon: 'settings', label: t('project.place.details'), run: () => open({ kind: 'details', id: projectId }) },
      { id: 'search', icon: 'search', label: t('project.place.search'), run: () => open({ kind: 'search', id: projectId }) },
      { id: 'library', icon: 'sources', label: t('project.place.library'), run: () => open({ kind: 'library', id: projectId }) },
      { id: 'evidence', icon: 'excerpt', label: t('project.place.evidence'), run: () => open({ kind: 'evidence', id: projectId }) },
      { id: 'design', icon: 'graph', label: t('project.place.design'), run: () => open({ kind: 'design', id: projectId }) },
      { id: 'memory', icon: 'ai', label: t('project.place.memory'), run: () => open({ kind: 'memory', id: projectId }) },
      { id: 'skills', icon: 'task', label: t('project.place.skills'), run: () => open({ kind: 'skills', id: projectId }) },
    ];
    if (isDesktopRuntime()) list.push({ id: 'agents', icon: 'ai', label: t('project.place.agents'), run: () => open({ kind: 'agents', id: projectId }) });
    return list;
  }, [t, open, projectId, course]);

  // W7: a memory's source can be a message: the board, with the conversation open there.
  const focusMessage = !view ? location.params?.message ?? null : null;
  React.useEffect(() => {
    if (focusMessage) setOpenRef.current(true);
  }, [focusMessage]);
  const [skillDraft, setSkillDraft] = React.useState<SkillDraft | null>(null);
  const viewKind = view?.kind ?? null;
  React.useEffect(() => {
    if (viewKind !== 'skills') setSkillDraft(null);
  }, [viewKind]);
  const openMemory = React.useCallback(
    (memoryId?: string) => open({ kind: 'memory', id: projectId, ...(memoryId ? { params: { focus: memoryId } } : {}) }),
    [open, projectId],
  );
  const saveSkillFrom = React.useCallback(
    (from: { readonly question: string; readonly messageIds: readonly string[] }) => {
      setSkillDraft({ instructions: from.question, sources: from.messageIds.map((id) => ({ type: 'message' as const, id, projectId })) });
      open({ kind: 'skills', id: projectId });
    },
    [open, projectId],
  );
  /** Where a memory came from: a message in a conversation, or a card on a board. */
  const openSource = React.useCallback(
    (source: SourceLink) => {
      const where = source.projectId ?? projectId;
      // Another project's space is unknown here; it moves itself if it is a course.
      const at = where === projectId ? space : 'research';
      if (source.type === 'answer' || source.type === 'message') {
        locationStore.push(projectMessageLocation(where, source.id, at));
        return;
      }
      if (where !== projectId) {
        locationStore.push(workbenchLocation(where, null, at));
        return;
      }
      bring(source.type === 'decision' ? decisionRef(source.id) : source.type === 'excerpt' ? knowledgeRef(source.id, 'evidence') : freeRef(source.id));
    },
    [projectId, bring, space],
  );

  const title = view ? viewTitle(view, index, t, course) : '';

  // A link to a project that is not here: say so, rather than open an empty board
  // that would start a project of its own. (A shared project that arrives later
  // opens by itself: the index follows the repository.)
  if (index.missing) {
    return (
      <div className="project-view project-view--missing" data-testid="project-missing">
        <div className="project-view__missing" role="status">
          <h1 className="project-view__missing-title">{t('project.missing.title')}</h1>
          <p className="project-view__missing-body">{t('project.missing.body')}</p>
          <button
            type="button"
            className="sk-btn sk-btn-md sk-btn-primary"
            onClick={allProjects}
            data-testid="project-missing-back"
          >
            {t(course ? 'course.allCourses' : 'project.allProjects')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <WordingProvider wording={course ? 'course' : null}>
    <ThinkingCollabProvider value={thinkingCollab}>
      <div
        className={`project-view${conversationOpen ? ` project-view--conversation${floats ? ' project-view--float' : ''}` : ''}`}
        style={{ '--project-conversation-width': `${pane.width}px` } as React.CSSProperties}
        data-testid="project-view"
      >
        <section className="project-view__main" aria-label={index.name || t('project.label')}>
          <header className="project-view__bar" data-testid="project-bar">
            {view ? (
              <button type="button" className="project-view__back" onClick={backToBoard} data-testid="project-back-to-board">
                <Icon name="arrowLeft" size="sm" />
                <span>{t('project.backToBoard')}</span>
              </button>
            ) : (
              <button
                type="button"
                className="project-view__back"
                onClick={allProjects}
                data-testid="project-all-projects"
              >
                <Icon name="arrowLeft" size="sm" />
                <span>{t(course ? 'course.allCourses' : 'project.allProjects')}</span>
              </button>
            )}
            <h1 className="project-view__name" data-testid="project-name">
              {index.name || t('project.newProject')}
            </h1>
            {!view && <PlacesMenu places={places} />}
            {view && (
              <p className="project-view__open" data-testid="project-open-title">
                {title}
              </p>
            )}
            {((course && !view) || !conversationOpen) && (
              <div className="project-view__end">
                {course && !view && (
                  // v0.6 S3: the course's question cards, one at a time.
                  <button
                    type="button"
                    className="sk-btn sk-btn-sm sk-btn-secondary project-view__review"
                    onClick={() => open({ kind: 'review', id: projectId })}
                    data-testid="course-review-open"
                  >
                    {t('courseReview.open')}
                  </button>
                )}
                {!conversationOpen && (
                  <ConversationToggle projectId={projectId} onOpen={() => setConversationOpen(true)} myName={aiSync.memberNames[userId] ?? null} />
                )}
              </div>
            )}
          </header>
          <div className="project-view__body">
            {/* The board stays under an open view, out of reach, so going back keeps your place. */}
            <div className="project-view__board" inert={view ? true : undefined} aria-hidden={view ? true : undefined}>
              <BoardEditor
                projectId={projectId}
                {...(course ? { space: 'course' as const } : {})}
                onOpenSource={(workId, page) => open({ kind: 'work', id: workId, ...(page !== undefined ? { params: { page: String(page) } } : {}) })}
                onAddSources={() => open({ kind: 'library', id: projectId, params: { add: '1' } })}
                onOpenArgument={(pointId) => open({ kind: 'argument', id: projectId, ...(pointId ? { params: { point: pointId } } : {}) })}
                onOpenOutput={(outputId) => open({ kind: 'output', id: outputId })}
                places={places}
                coveredRight={boardCoveredRight}
              />
            </div>
            {view && (
              <div className="project-view__opened" data-testid="project-opened" data-view-kind={view.kind}>
                <React.Suspense fallback={<p className="project-loading sk-delayed-fallback" role="status">{t('project.opening')}</p>}>
                  <React.Fragment key={`${view.kind}:${view.id}`}>
                    <OpenedView
                      view={view}
                      projectId={projectId}
                      userId={userIdRef}
                      open={open}
                      bring={bring}
                      backToBoard={backToBoard}
                      role={aiSync.role}
                      names={aiSync.memberNames}
                      skillDraft={skillDraft}
                      openSource={openSource}
                      createDisagreement={(claimId, question) =>
                        void openDisagreement(repository, { projectId, claimId, question }, { userId: userIdRef.current }).then((d) =>
                          bring(disagreementRef(d.id)),
                        )
                      }
                    />
                  </React.Fragment>
                </React.Suspense>
              </div>
            )}
          </div>
        </section>
        {conversationOpen && (
          <aside id="project-conversation" className="project-view__conversation" aria-label={t(aiSync.hasMembers ? 'conversation.title' : 'conversation.titleSolo')} data-testid="project-conversation">
            <React.Suspense fallback={<p className="project-loading sk-delayed-fallback" role="status">{t('conversation.loading')}</p>}>
              <ConversationAside
                projectId={projectId}
                {...(index.question ? { projectQuestion: index.question } : {})}
                names={aiSync.memberNames}
                hasMembers={aiSync.hasMembers}
                role={aiSync.role}
                onClose={() => setConversationOpen(false)}
                onOpenBoard={backToBoard}
                onOpenMemory={openMemory}
                onOpenSkills={() => open({ kind: 'skills', id: projectId })}
                onSaveSkill={saveSkillFrom}
                focusMessageId={focusMessage}
                {...(course ? { course: true } : {})}
              />
            </React.Suspense>
          </aside>
        )}
        {!floats && (
          // One bar, open or not, so a drag that opens the conversation keeps going and is saved.
          <PaneSeparator
            spec={CONVERSATION_PANE}
            layout={pane}
            onLayout={(next: PaneLayout, commit: boolean) => setPane(next, commit)}
            paneSide="right"
            name={t(aiSync.hasMembers ? 'conversation.title' : 'conversation.titleSolo')}
            {...(conversationOpen ? { controls: 'project-conversation' } : {})}
            className="pane-separator--edge-right project-view__separator"
            style={conversationOpen ? { right: pane.width - 3 } : undefined}
            testId="project-conversation-separator"
          />
        )}
      </div>
    </ThinkingCollabProvider>
    </WordingProvider>
  );
}

type T = ReturnType<typeof useT>;

function viewTitle(view: ProjectViewInput, index: ProjectIndex, t: T, course: boolean): string {
  switch (view.kind) {
    case 'details':
      return t('project.place.details');
    case 'library':
      return t(course ? 'course.place.library' : 'project.place.library');
    case 'search':
      return t('project.place.search');
    case 'evidence':
      return t('project.place.evidence');
    case 'design':
      return t('project.place.design');
    case 'agents':
      return t('project.place.agents');
    case 'work':
      return index.works.get(view.id) || t('project.view.source');
    case 'output':
      return index.outputs.get(view.id) || t('project.view.writing');
    case 'report':
      return t('project.view.report', { title: index.outputs.get(view.id) || t('project.view.writing') });
    case 'argument':
      return t('project.view.argument');
    case 'task':
      return index.tasks.get(view.id) || t('project.view.task');
    case 'memory':
      return t('project.place.memory');
    case 'skills':
      return t('project.place.skills');
    case 'review':
      return t('project.view.review');
  }
}

interface OpenedViewProps {
  readonly view: ProjectViewInput;
  readonly projectId: string;
  readonly userId: React.MutableRefObject<string>;
  readonly open: (input: ProjectViewInput | null) => void;
  readonly bring: (ref: CanvasObjectRef) => void;
  readonly backToBoard: () => void;
  readonly createDisagreement: (claimId: string, question: string) => void;
  readonly role: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly skillDraft: SkillDraft | null;
  readonly openSource: (source: SourceLink) => void;
}

/** What opens in place of the board. Each surface keeps its own props; navigation becomes another view, or the board. */
/** W4: in a shared project, the document editor knows who is changing which paragraph. */
function SharedWriting(props: {
  readonly projectId: string;
  readonly userId: string;
  readonly role: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const collab = useWritingCollab({ projectId: props.projectId, userId: props.userId, role: props.role, names: props.names });
  return <WritingCollabContext.Provider value={collab}>{props.children}</WritingCollabContext.Provider>;
}

function OpenedView(props: OpenedViewProps): React.ReactElement {
  const { view, projectId, open, backToBoard } = props;
  const t = useT();
  const { repository } = useResearchDeps();
  const library = (): void => open({ kind: 'library', id: projectId });
  const evidence = (): void => open({ kind: 'evidence', id: projectId });
  const work = (workId: string, pageNumber?: number): void =>
    open({ kind: 'work', id: workId, ...(pageNumber ? { params: { page: String(pageNumber) } } : {}) });
  const argumentAt = (claimId?: string): void => open({ kind: 'argument', id: projectId, ...(claimId ? { params: { point: claimId } } : {}) });
  const design = (questionId?: string): void => open({ kind: 'design', id: projectId, ...(questionId ? { params: { question: questionId } } : {}) });

  switch (view.kind) {
    case 'details':
      return (
        <ProjectHome
          projectId={projectId}
          initialDetailsOpen
          onOpenDiscovery={() => open({ kind: 'search', id: projectId })}
          onOpenLibrary={library}
          onOpenEvidence={evidence}
          onOpenBoard={backToBoard}
          onOpenReader={({ workId }) => work(workId)}
          onOpenDesign={({ questionId }) => design(questionId)}
          onOpenTask={({ taskId }) => open({ kind: 'task', id: taskId })}
          onOpenOutput={({ outputId }) => open({ kind: 'output', id: outputId })}
        />
      );
    case 'library':
      return (
        <Sources
          projectId={projectId}
          initialView="library"
          initialAdd={view.params?.add === '1'}
          onOpenReader={({ workId }) => work(workId)}
          onBackToProject={backToBoard}
        />
      );
    case 'search':
      return <Discovery projectId={projectId} onClose={backToBoard} onOpenLibrary={library} />;
    case 'work':
      return (
        <ResearchReader
          projectId={projectId}
          workId={view.id}
          onBackToLibrary={backToBoard}
          onOpenEvidence={evidence}
          {...(view.params?.page ? { initialPageNumber: Number(view.params.page) } : {})}
        />
      );
    case 'evidence':
      return <EvidenceWorkspace projectId={projectId} onBackToProject={backToBoard} onOpenLibrary={library} onOpenWork={({ workId }) => work(workId)} />;
    case 'output':
      return (
        <SharedWriting projectId={projectId} userId={props.userId.current} role={props.role} names={props.names}>
        <OutputWorkspace
          projectId={projectId}
          outputId={view.id}
          onBackToProject={backToBoard}
          // A citation in a draft opens its source at the cited page.
          onJumpToEvidence={({ evidenceId }) =>
            void repository.listEvidence({ projectId }).then((all) => {
              const e = all.find((x) => x.id === evidenceId);
              if (e) work(e.workId, e.locator.pageNumber);
              else evidence();
            })
          }
          onJumpToClaim={({ claimId }) => argumentAt(claimId)}
          onOpenReader={({ workId }) => work(workId)}
          onOpenReport={() => open({ kind: 'report', id: view.id })}
        />
        </SharedWriting>
      );
    case 'report':
      return (
        <ProvenanceReportView
          outputId={view.id}
          onOpenOutput={() => open({ kind: 'output', id: view.id })}
          onOpenSource={({ workId, pageNumber }) => work(workId, pageNumber)}
        />
      );
    case 'argument':
      return (
        <ArgumentEditor
          projectId={projectId}
          {...(view.params?.point ? { focusPointId: view.params.point } : {})}
          onOpenSource={({ workId, pageNumber }) => work(workId, pageNumber)}
          onOpenOutput={(outputId) => open({ kind: 'output', id: outputId })}
          onOpenSources={library}
          // Ideas are cards on the board now (plan §8).
          onOpenBoard={backToBoard}
          onRaiseDisagreement={props.createDisagreement}
          onOpenDisagreement={(id) => props.bring(disagreementRef(id))}
        />
      );
    case 'agents':
      return (
        <AgentAccessView
          projectId={projectId}
          onOpenExcerpts={evidence}
        />
      );
    case 'design':
      return <DesignWorkspace projectId={projectId} {...(view.params?.question ? { questionId: view.params.question } : {})} onBackToProject={backToBoard} />;
    case 'task':
      return (
        <TaskDetail
          projectId={projectId}
          taskId={view.id}
          onBackToProject={backToBoard}
          onOpenQuestion={() => design()}
          onOpenDecision={() => design()}
        />
      );
    case 'memory':
      return <MemoryView projectId={projectId} role={props.role} names={props.names} focusId={view.params?.focus ?? null} onOpenSource={props.openSource} onOpenSkills={() => props.open({ kind: 'skills', id: projectId })} />;
    case 'skills':
      return <SkillsView projectId={projectId} role={props.role} names={props.names} draft={props.skillDraft} />;
    case 'review':
      return <ReviewOver projectId={projectId} userId={props.userId.current} onOpenSource={(workId, page) => work(workId, page)} />;
    default:
      return (
        <p className="project-loading" role="status">
          {t('project.cantOpen')}
        </p>
      );
  }
}

/** v0.6 S3: the course's question cards, flipped one at a time, over its board. */
function ReviewOver(props: { readonly projectId: string; readonly userId: string; readonly onOpenSource: (workId: string, page?: number) => void }): React.ReactElement {
  const t = useT();
  const repository = useBoardRepository();
  const container = React.useMemo(() => projectContainer(null, props.projectId), [props.projectId]);
  const deps = React.useMemo(() => (repository ? { repository, actor: userActor(props.userId) } : null), [repository, props.userId]);
  if (!deps) {
    return (
      <p className="project-loading" role="status">
        {t('board.unavailable')}
      </p>
    );
  }
  return <CourseReview deps={deps} container={container} courseId={props.projectId} userId={props.userId} onOpenSource={props.onOpenSource} />;
}
