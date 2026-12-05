/**
 * StudyKit v0.6 — project routes (ADR-003 §3, ADR-005 W6).
 *
 * A project opens on its board. The URL names only what is opened in
 * place of the board, if anything:
 *
 *   #/research/workbench/<projectId>                  the board
 *   #/research/workbench/<projectId>?open=<kind>:<id> a view opened over it
 *
 * Every older project URL (project, library, reader, evidence, output,
 * design, task-detail, cognitive-canvas, and the v0.5 tabs that the board
 * replaced) maps to the view it showed, or to the board, so old links and
 * bookmarks keep working.
 */

import { isFeatureEnabled } from '../feature-flags';
import { makeAppLocation, type AppLocation, type ContainerRef } from '../../domain/workspace';

/** What can be opened in place of the board. */
export type ProjectViewKind =
  | 'details'
  | 'library'
  | 'search'
  | 'work'
  | 'evidence'
  | 'output'
  | 'report'
  | 'argument'
  | 'agents'
  | 'design'
  | 'task'
  | 'memory'
  | 'skills';

export interface ProjectViewInput {
  readonly kind: ProjectViewKind;
  readonly id: string;
  readonly params?: Readonly<Record<string, string>>;
}

const VIEW_KINDS: ReadonlySet<string> = new Set<ProjectViewKind>([
  'details', 'library', 'search', 'work', 'evidence', 'output', 'report', 'argument', 'agents', 'design', 'task', 'memory', 'skills',
]);

/** v0.5 tabs the board took over (plan §8): their links open the board. */
const BOARD_KINDS: ReadonlySet<string> = new Set(['board', 'overview', 'brainstorm', 'disagreement', 'agenda']);

/** Project-scoped Research surfaces that open the project view. */
const PROJECT_SURFACES: ReadonlySet<AppLocation['surface']> = new Set<AppLocation['surface']>([
  'workbench', 'project', 'library', 'reader', 'evidence', 'output', 'design', 'task-detail', 'cognitive-canvas',
]);

export function isWorkbenchEnabled(): boolean {
  return isFeatureEnabled('v05Workbench') && isFeatureEnabled('v04Research');
}

/** True when `location` should render as a project (its board). */
export function isWorkbenchLocation(location: AppLocation): boolean {
  return (
    isWorkbenchEnabled() &&
    location.mode === 'research' &&
    location.container?.kind === 'project' &&
    PROJECT_SURFACES.has(location.surface)
  );
}

function projectContainer(projectId: string): ContainerRef {
  return { workspaceId: null, mode: 'research', kind: 'project', id: projectId };
}

export function encodeOpenParam(input: ProjectViewInput): string {
  return `${input.kind}:${input.id}`;
}

/** The view an `open` parameter names; null for the board (or anything unknown). */
export function decodeOpenParam(value: string | undefined): ProjectViewInput | null {
  if (!value) return null;
  const at = value.indexOf(':');
  if (at <= 0 || at === value.length - 1) return null;
  const kind = value.slice(0, at);
  const id = value.slice(at + 1);
  if (!VIEW_KINDS.has(kind)) return null;
  return { kind: kind as ProjectViewKind, id };
}

/** Location of project `projectId`: its board, or `input` opened over it. */
export function workbenchLocation(projectId: string, input?: ProjectViewInput | null): AppLocation {
  const params: Record<string, string> = input ? { open: encodeOpenParam(input), ...(input.params ?? {}) } : {};
  return makeAppLocation({
    mode: 'research',
    surface: 'workbench',
    container: projectContainer(projectId),
    ...(input ? { params } : {}),
  });
}

/** W7: the project's board with the conversation open at one message. */
export function projectMessageLocation(projectId: string, messageId: string): AppLocation {
  return makeAppLocation({ mode: 'research', surface: 'workbench', container: projectContainer(projectId), params: { message: messageId } });
}

/** True when the location is already the canonical project URL (no rewrite needed). */
export function isCanonicalProjectLocation(location: AppLocation): boolean {
  if (location.surface !== 'workbench') return false;
  const open = location.params?.open;
  return !open || decodeOpenParam(open) !== null;
}

/**
 * The view a project-scoped location asks for, or null for the board.
 * A view's own parameters (a page, a point) travel next to `open`.
 */
export function editorInputForLocation(location: AppLocation): ProjectViewInput | null {
  const projectId = location.container?.id;
  if (!projectId || location.mode !== 'research') return null;
  const params = location.params ?? {};
  const own = (keys: readonly string[]): { params?: Record<string, string> } => {
    const picked: Record<string, string> = {};
    for (const key of keys) if (params[key]) picked[key] = params[key]!;
    return Object.keys(picked).length > 0 ? { params: picked } : {};
  };
  switch (location.surface) {
    case 'workbench': {
      const open = params.open ?? '';
      const kind = open.slice(0, open.indexOf(':'));
      if (BOARD_KINDS.has(kind)) {
        // The old overview with its details open is the project's details now.
        return kind === 'overview' && params.details === '1' ? { kind: 'details', id: projectId } : null;
      }
      const input = decodeOpenParam(open);
      return input ? { ...input, ...own(['page', 'point', 'question', 'add', 'focus']) } : null;
    }
    case 'project':
      return params.details === '1' ? { kind: 'details', id: projectId } : null;
    case 'library':
      return params.view === 'search'
        ? { kind: 'search', id: projectId }
        : { kind: 'library', id: projectId, ...own(['add']) };
    case 'reader':
      if (params.view === 'discovery') return { kind: 'search', id: projectId };
      return location.surfaceId ? { kind: 'work', id: location.surfaceId, ...own(['page']) } : { kind: 'library', id: projectId };
    case 'evidence':
      return { kind: 'evidence', id: projectId };
    case 'output':
      return location.surfaceId ? { kind: 'output', id: location.surfaceId } : null;
    case 'design':
      return { kind: 'design', id: projectId, ...own(['question']) };
    case 'task-detail':
      return location.surfaceId ? { kind: 'task', id: location.surfaceId } : null;
    case 'cognitive-canvas':
      // The old canvas was brought onto the board (v0.6).
      return null;
    default:
      return null;
  }
}
