/**
 * The project board (v0.6), the heart of a project's view (W6). The
 * board itself is loaded on first open, so it costs nothing on the first
 * screen.
 */

import React from 'react';
import { boardCursors, sendCursor } from './realtime';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { useCurrentUserId } from '../../lib/auth';
import { listEvidenceLibrary, reuseEvidence } from '../../application/research/evidenceLibrary';
import { useT } from '../../shared/i18n';
import { useBoardRepository } from './boardWiring';
import { chooseSourceFile, importFilesAsSources, pickPdfFiles } from '../../application/research/importFiles';
import { useBoardResearchContent } from './boardResearchContent';
import type { BoardActions, BoardPlace, CardReaderProps, CardWriterProps, KeptCardText } from '../../features/board/content';
import { keptAside } from '../../application/sync/keptAside';
import { moveLegacyAiSummaries } from '../../application/research/importLegacyLiterature';
import { legacyImportWords } from '../../features/research/legacyImportWords';
import { isTextValue, readText } from '../../domain/text';
import { openCapsule } from '../../features/ai/ui/openCapsule';
import { useResearchDeps } from '../../features/research/researchContext';
import { movePoint } from '../../application/research/argument';
import { createClaim } from '../../application/research/researchUseCases';
import { RelateError, relateExcerptToPoint, undoRelate, unrelate } from '../../application/research/relateExcerpt';
import type { BoardRelateOutcome, BoardRelationKind } from '../../features/board/content';
import { migrateToBoard } from '../../application/board/migrateToBoard';
import { exportFileName, exportProject } from '../../application/board/exportProject';
import { useCanvasRepositoryFromRuntime } from './canvasWiringContext';
import { openSharedProject } from './sharedSync';
import { useThinkingCollab } from '../../features/research/thinkingCollab';
import { composeFromPoints } from '../../application/output/writingUseCases';
import { sectionTask } from '../../application/conversation/conversationUseCases';
import type { WritingCollab } from '../../features/writing/collab';
import type { DisagreementOps } from '../../features/board/content';
import { raiseDisagreement, settleWithDecision, type DisagreementCardDeps } from '../../application/board/disagreementCards';
import { addPosition, attachEvidence, detachEvidence } from '../../application/research/disagreements';
import { roleCan } from '../../application/sync/registry';

/** v0.6 S2: a course's reading card holds the slides and the notes beside them. */
const COURSE_READING_SIZE = { w: 1180, h: 860 } as const;

// The notes beside a course's slides come with the first slides opened.
const NotesBeside = React.lazy(() => import('../../features/study/NotesBeside').then((m) => ({ default: m.NotesBeside })));

/** Projects whose old canvases and brainstorms were already looked at this session. */
const migrated = new Set<string>();

const BoardView = React.lazy(() => import('../../features/board/BoardView').then((m) => ({ default: m.BoardView })));
// v0.6: the box where the AI writes what it sees on the board (AI agent plan §3).
const BoardStatusWiring = React.lazy(() => import('./BoardStatusWiring'));
// pdf.js comes with the reader, on the first card opened for reading.
const CardReader = React.lazy(() => import('../../features/research/reader/CardReader'));
// The writer (and the export, the report) comes with the first writing card opened.
const BoardWriter = React.lazy(() => import('./BoardWriter'));

export interface BoardEditorProps {
  readonly projectId: string;
  /** Open a source in the reader, at a page if given. */
  readonly onOpenSource?: (workId: string, page?: number) => void;
  readonly onAddSources?: () => void;
  /** Open the argument editor, at a point if given. */
  readonly onOpenArgument?: (pointId?: string) => void;
  /** Open a piece of writing in the full editor (W4: citation checks, AI drafts). */
  readonly onOpenOutput?: (outputId: string) => void;
  /** What ⌘K can open over the board (W6). */
  readonly places?: readonly BoardPlace[];
  /** v0.6 S1: a course's board has no excerpts from other projects in its drawer. */
  readonly space?: 'research' | 'course';
  /** Pixels on the right of the board covered by the floating conversation (narrow window). */
  readonly coveredRight?: number;
}

const FREE_CARD = 'board/free_card';

/** Card text kept aside by sync on this device, by card id. */
function useKeptCards(projectId: string): ReadonlyMap<string, KeptCardText> {
  const version = React.useSyncExternalStore(
    (fn) => keptAside.subscribe(fn),
    () => keptAside.snapshotVersion(),
    () => keptAside.snapshotVersion(),
  );
  return React.useMemo(() => {
    const map = new Map<string, KeptCardText>();
    for (const k of keptAside.list(projectId)) {
      if (k.type !== FREE_CARD) continue;
      const mine = isTextValue(k.mine.text) ? readText(k.mine.text) : null;
      if (mine !== null) map.set(k.entityId, { mine, theirsBy: k.theirsBy });
    }
    return map;
  }, [projectId, version]);
}

export function BoardEditor({ projectId, onOpenSource, onAddSources, onOpenArgument, onOpenOutput, places, space, coveredRight = 0 }: BoardEditorProps): React.ReactElement {
  const course = space === 'course';
  const t = useT();
  const research = useResearchDeps();
  const content = useBoardResearchContent(projectId);
  // The workbench passes new callbacks on every render; the board gets
  // stable ones so its cards don't all redraw each time.
  const repository = useBoardRepository();
  const userId = useCurrentUserId();
  const people = useThinkingCollab();
  const notesDeps = React.useRef<BoardDeps | null>(null);
  const latest = React.useRef({ onOpenSource, onAddSources, onOpenArgument, onOpenOutput, boardRepository: repository, userId, people, content });
  latest.current = { onOpenSource, onAddSources, onOpenArgument, onOpenOutput, boardRepository: repository, userId, people, content };
  const names = people.memberNames;
  const role = people.role ?? null;
  const hasFull = Boolean(onOpenOutput);
  const hasOpen = Boolean(onOpenSource);
  const hasAdd = Boolean(onAddSources);
  const hasArgument = Boolean(onOpenArgument);
  const keptCards = useKeptCards(projectId);
  // W3: others' pointers on a shared board (nothing is sent or shown when not shared).
  const pointers = React.useMemo(() => {
    const source = boardCursors(projectId);
    return { subscribe: source.subscribe, get: source.get, send: (boardId: string, x: number, y: number) => sendCursor(projectId, boardId, x, y) };
  }, [projectId]);
  const actions = React.useMemo<BoardActions>(
    () => ({
      pointers,
      ...(hasOpen ? { openSource: (workId: string, page?: number) => latest.current.onOpenSource?.(workId, page) } : {}),
      ...(hasAdd ? { addSources: () => latest.current.onAddSources?.() } : {}),
      // v0.6 S1: PDFs dropped from the computer become sources, placed where dropped.
      importFiles: (files: readonly File[]) => importFilesAsSources(research.repository, { projectId, files }),
      // A course's "Choose files": straight to the file chooser, not the library page.
      ...(course
        ? {
            chooseFiles: async () =>
              research.sourceAssets
                ? chooseSourceFile(research.repository, research.sourceAssets, projectId)
                : importFilesAsSources(research.repository, { projectId, files: await pickPdfFiles() }),
          }
        : {}),
      // ⌘K on the board opens its palette; the AI is one entry in it.
      ask: () => openCapsule({ surface: 'intent-capsule', container: projectContainer(null, projectId) }),
      ...(places ? { places } : {}),
      // W7: verified excerpts from the user's other projects (not in a course).
      ...(course
        ? {}
        : {
            evidenceLibrary: {
              load: () => listEvidenceLibrary(research.repository, { projectId, userId: latest.current.userId || null }),
              reuse: async (id: string) => (await reuseEvidence(research.repository, { evidenceId: id, projectId })).id,
            },
          }),
      // The outline lens orders the argument itself (plan §3.4), through the argument's own use case.
      movePoint: (pointId: string, offset: -1 | 1) => movePoint(research.repository, { projectId, claimId: pointId, offset }),
      ...(hasArgument ? { openArgument: (pointId?: string) => latest.current.onOpenArgument?.(pointId) } : {}),
      // A line between an excerpt and a point is a real relation (plan §6, W2).
      relate: async (excerptId: string, pointId: string, relation: BoardRelationKind): Promise<BoardRelateOutcome> => {
        try {
          const result = await relateExcerptToPoint(research.repository, { projectId, evidenceId: excerptId, claimId: pointId, relation });
          return { ok: true, relationId: result.link.id, undo: () => undoRelate(research.repository, result) };
        } catch (error) {
          return { ok: false, problem: error instanceof RelateError ? error.problem : 'failed' };
        }
      },
      unrelate: (relationId: string) => unrelate(research.repository, relationId),
      makePoint: async (title: string) => (await createClaim(research.repository, { projectId, title, body: '' })).id,
      exportProject: async () => {
        const board = latest.current.boardRepository;
        if (!board) throw new Error('board storage is not ready');
        const project = await research.repository.getProject(projectId);
        const data = await exportProject({ board, research: research.repository, container: projectContainer(null, projectId), userId: latest.current.userId });
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = exportFileName(project?.name || projectId, data.exportedAt);
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      // W4: "write it up" from selected points, in the interface's language.
      writeFromPoints: async (pointIds: readonly string[]) => {
        const { output } = await composeFromPoints(research.repository, {
          projectId,
          pointIds,
          title: '',
          phrases: {
            against: (notes) => t('writing.compose.against', { notes }),
            againstBare: t('writing.compose.againstBare'),
            limits: (notes) => t('writing.compose.limits', { notes }),
            limitsBare: t('writing.compose.limitsBare'),
          },
        });
        return output.id;
      },
      names,
      // W5: shared with others: writing-alone areas, disagreements from the conversation.
      group: Boolean(role),
      disagreements: (() => {
        const cardDeps = (): DisagreementCardDeps => {
          const board = latest.current.boardRepository;
          if (!board) throw new Error('board storage is not ready');
          return { board: { repository: board, actor: userActor(latest.current.userId) }, container: projectContainer(null, projectId), research: research.repository, projectId };
        };
        const me = () => ({ userId: latest.current.userId });
        const ops: DisagreementOps = {
          // As the server allows: owners and editors open and settle; commenters add and back their own views.
          canManage: !role || roleCan(role, 'board.edit'),
          canContribute: !role || roleCan(role, 'board.contribute'),
          raise: async (input) => (await raiseDisagreement(cardDeps(), { question: input.question, claimId: input.claimId ?? null, at: input.at })).card,
          addPosition: async (input) => {
            const holder = input.holderId && input.holderId !== latest.current.userId ? names[input.holderId] ?? '' : '';
            await addPosition(
              research.repository,
              { disagreementId: input.disagreementId, stance: input.stance, holder, ...(input.holderId ? { holderId: input.holderId } : {}) },
              me(),
            );
          },
          attach: (input) => attachEvidence(research.repository, input),
          detach: (input) => detachEvidence(research.repository, input),
          settle: async (input) => {
            const d = latest.current.content.disagreementsById?.get(input.disagreementId);
            await settleWithDecision(cardDeps(), {
              disagreementId: input.disagreementId,
              summary: input.summary,
              positionId: input.positionId,
              decide: input.decide,
              messageIds: [...(d?.fromMessages ?? []), ...(d?.positions.flatMap((p) => p.fromMessages ?? []) ?? [])],
              participants: d?.positions.flatMap((p) => (p.holderId ? [p.holderId] : [])) ?? [],
              at: input.at,
            });
          },
        };
        return ops;
      })(),
      renderWriter: (writer: CardWriterProps) => {
        // A section given to someone becomes their to-do on this board.
        const ownerSet: NonNullable<WritingCollab['ownerSet']> = (input) => {
          const board = latest.current.boardRepository;
          if (!board) return;
          void sectionTask(
            { repository: board, actor: userActor(latest.current.userId) },
            projectContainer(null, projectId),
            {
              sectionId: input.sectionId,
              text: t('writing.ownerTask', { n: input.sectionNumber, section: input.sectionTitle, title: input.outputTitle }),
              assignee: input.owner,
              at: { inbox: 'todo', name: t('conversation.inbox') },
            },
          ).catch((error: unknown) => console.warn('[board] could not add the section to-do', error));
        };
        return (
          <React.Suspense
            fallback={
              <p className="project-loading" role="status">
                {t('writing.loading')}
              </p>
            }
          >
            <BoardWriter
              projectId={projectId}
              userId={latest.current.userId}
              role={role}
              names={names}
              {...writer}
              onOwnerSet={ownerSet}
              {...(hasFull ? { onOpenFull: () => latest.current.onOpenOutput?.(writer.outputId) } : {})}
            />
          </React.Suspense>
        );
      },
      renderReader: (reader: CardReaderProps) => (
        <React.Suspense
          fallback={
            <p className="project-loading" role="status">
              {t('cardReader.opening')}
            </p>
          }
        >
          {course ? (
            // v0.6 S2: a course reads its slides with the notes beside them.
            <div className="course-reader" data-testid="course-reader">
              <CardReader projectId={projectId} {...reader} />
              {notesDeps.current ? (
                <NotesBeside
                  deps={notesDeps.current}
                  container={projectContainer(null, projectId)}
                  workId={reader.workId}
                  {...(reader.itemId ? { itemId: reader.itemId } : {})}
                  page={reader.page}
                  onPage={reader.onPageChange}
                />
              ) : null}
            </div>
          ) : (
            <CardReader
              projectId={projectId}
              {...reader}
              {...(hasOpen ? { onOpenFull: (page: number) => latest.current.onOpenSource?.(reader.workId, page) } : {})}
            />
          )}
        </React.Suspense>
      ),
      ...(course ? { readingSize: COURSE_READING_SIZE } : {}),
      ...(coveredRight > 0 ? { coveredRight } : {}),
      ...(keptCards.size > 0 ? { keptCards, resolveKeptCard: (cardId: string) => keptAside.resolve(projectId, FREE_CARD, cardId) } : {}),
    }),
    [pointers, hasOpen, hasAdd, hasArgument, hasFull, projectId, t, research.repository, research.sourceAssets, names, role, places, course, keptCards, coveredRight],
  );
  const container = React.useMemo(() => projectContainer(null, projectId), [projectId]);
  // A shared project stays current while its board is open (W3).
  React.useEffect(() => openSharedProject(projectId), [projectId]);
  const deps = React.useMemo<BoardDeps | null>(
    () => (repository ? { repository, actor: userActor(userId) } : null),
    [repository, userId],
  );
  notesDeps.current = deps;
  // Old canvases and brainstorms come onto the board once (plan §7.3);
  // the board records what came over, so this is cheap to repeat.
  const canvas = useCanvasRepositoryFromRuntime();
  React.useEffect(() => {
    if (!deps || migrated.has(projectId)) return;
    migrated.add(projectId);
    migrateToBoard(deps, container, { canvas, research: research.repository }).catch((error: unknown) => {
      migrated.delete(projectId);
      console.warn('[board] could not bring old canvases onto the board', error);
    });
    // AI summaries from the old literature hub: out of a hidden conversation, into the notes.
    moveLegacyAiSummaries(research.repository, projectId, legacyImportWords(t)).catch((error: unknown) => {
      console.warn('[board] could not move old AI summaries into the notes', error);
    });
  }, [deps, container, canvas, research.repository, projectId, t]);
  if (!deps) {
    return (
      <p className="project-loading" role="status" data-testid="board-unavailable">
        {t('board.unavailable')}
      </p>
    );
  }
  return (
    <React.Suspense
      fallback={
        <p className="project-loading sk-delayed-fallback" role="status">
          {t('board.loading')}
        </p>
      }
    >
      <div className="board-host">
        <BoardView deps={deps} container={container} content={content} actions={actions} />
        <React.Suspense fallback={null}>
          <BoardStatusWiring deps={deps} container={container} projectId={projectId} />
        </React.Suspense>
      </div>
    </React.Suspense>
  );
}
