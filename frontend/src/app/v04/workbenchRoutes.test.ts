import { afterEach, describe, expect, it } from 'vitest';
import { __resetFeatureFlagsForTests, __setFeatureFlagForTests } from '../feature-flags';
import { makeAppLocation, type AppLocation } from '../../domain/workspace';
import {
  decodeOpenParam,
  editorInputForLocation,
  encodeOpenParam,
  isCanonicalProjectLocation,
  isCourseBoardLocation,
  projectMessageLocation,
  isWorkbenchLocation,
  workbenchLocation,
} from './workbenchRoutes';
import { decodeLocationFromHash, encodeLocationToHash } from './locationStore';

const P = 'proj-1';
const container = { workspaceId: null, mode: 'research' as const, kind: 'project' as const, id: P };

function loc(
  surface: AppLocation['surface'],
  extra: { surfaceId?: string; params?: Record<string, string> } = {},
): AppLocation {
  return makeAppLocation({ mode: 'research', surface, container, ...extra });
}

afterEach(() => __resetFeatureFlagsForTests());

describe('workbench routes: open param', () => {
  it('encodes and decodes kind:id, keeping colons in ids', () => {
    const input = { kind: 'work' as const, id: 'doi:10.1/x' };
    expect(encodeOpenParam(input)).toBe('work:doi:10.1/x');
    expect(decodeOpenParam('work:doi:10.1/x')).toEqual(input);
  });

  it('rejects empty, malformed and unknown kinds', () => {
    expect(decodeOpenParam(undefined)).toBeNull();
    expect(decodeOpenParam('work')).toBeNull();
    expect(decodeOpenParam(':id')).toBeNull();
    expect(decodeOpenParam('work:')).toBeNull();
    expect(decodeOpenParam('mystery:1')).toBeNull();
  });

  it('survives the hash round-trip', () => {
    const location = workbenchLocation(P, { kind: 'work', id: 'doi:10.1/x' });
    const decoded = decodeLocationFromHash(encodeLocationToHash(location));
    expect(decoded?.surface).toBe('workbench');
    expect(editorInputForLocation(decoded!)).toEqual({ kind: 'work', id: 'doi:10.1/x' });
  });
});

describe('workbench routes: legacy links', () => {
  it.each([
    ['project', {}, null],
    ['project', { params: { details: '1' } }, { kind: 'details', id: P }],
    ['reader', { surfaceId: 'w-1', params: { page: '3' } }, { kind: 'work', id: 'w-1', params: { page: '3' } }],
    ['library', {}, { kind: 'library', id: P }],
    ['library', { params: { add: '1' } }, { kind: 'library', id: P, params: { add: '1' } }],
    ['library', { params: { view: 'search' } }, { kind: 'search', id: P }],
    ['reader', { surfaceId: 'w-1' }, { kind: 'work', id: 'w-1' }],
    ['reader', { params: { view: 'discovery' } }, { kind: 'search', id: P }],
    ['evidence', { params: { claim: 'c-1' } }, { kind: 'evidence', id: P }],
    ['output', { surfaceId: 'o-1' }, { kind: 'output', id: 'o-1' }],
    ['design', { params: { question: 'q-1' } }, { kind: 'design', id: P, params: { question: 'q-1' } }],
    ['task-detail', { surfaceId: 't-1' }, { kind: 'task', id: 't-1' }],
    // The old canvas is gone (v0.6); its links open the board.
    ['cognitive-canvas', { surfaceId: 'v-1', params: { evidence: 'e-1' } }, null],
  ] as const)('%s %j → %j', (surface, extra, expected) => {
    expect(editorInputForLocation(loc(surface, extra as never))).toEqual(expected);
  });
});

describe('workbench routes: v0.5 tabs the board took over (W6)', () => {
  const at = (params: Record<string, string>) => makeAppLocation({ mode: 'research', surface: 'workbench', container, params });

  it.each(['board', 'overview', 'brainstorm', 'disagreement', 'agenda'])('%s opens the board', (kind) => {
    const location = at({ open: `${kind}:${P}` });
    expect(editorInputForLocation(location)).toBeNull();
    expect(isCanonicalProjectLocation(location)).toBe(false);
  });

  it('the overview with its details open becomes the details view', () => {
    expect(editorInputForLocation(at({ open: `overview:${P}`, details: '1' }))).toEqual({ kind: 'details', id: P });
  });

  it('W7: memory (with the memory to show) and skills are views; a message opens on the board', () => {
    expect(editorInputForLocation(at({ open: `memory:${P}`, focus: 'mem-1' }))).toEqual({ kind: 'memory', id: P, params: { focus: 'mem-1' } });
    expect(editorInputForLocation(at({ open: `skills:${P}` }))).toEqual({ kind: 'skills', id: P });
    const message = projectMessageLocation(P, 'm-1');
    expect(editorInputForLocation(message)).toBeNull();
    expect(message.params).toEqual({ message: 'm-1' });
    expect(isCanonicalProjectLocation(message)).toBe(true);
  });

  it('a view keeps its own parameters next to open', () => {
    const location = workbenchLocation(P, { kind: 'argument', id: P, params: { point: 'c-1' } });
    expect(location.params).toEqual({ open: `argument:${P}`, point: 'c-1' });
    expect(isCanonicalProjectLocation(location)).toBe(true);
    expect(editorInputForLocation(location)).toEqual({ kind: 'argument', id: P, params: { point: 'c-1' } });
    expect(isCanonicalProjectLocation(workbenchLocation(P))).toBe(true);
    expect(isCanonicalProjectLocation(loc('reader', { surfaceId: 'w-1' }))).toBe(false);
  });
});

describe('workbench routes: flag gating', () => {
  it('is off unless both v05Workbench and v04Research are on', () => {
    expect(isWorkbenchLocation(loc('library'))).toBe(false);
    __setFeatureFlagForTests('v05Workbench', true);
    expect(isWorkbenchLocation(loc('library'))).toBe(false);
    __setFeatureFlagForTests('v04Research', true);
    expect(isWorkbenchLocation(loc('library'))).toBe(true);
  });

  it('never takes over Research home or Study', () => {
    __setFeatureFlagForTests('v05Workbench', true);
    __setFeatureFlagForTests('v04Research', true);
    expect(isWorkbenchLocation(makeAppLocation({ mode: 'research', surface: 'research-home' }))).toBe(false);
    expect(isWorkbenchLocation(makeAppLocation({ mode: 'study', surface: 'study-home' }))).toBe(false);
  });
});

describe('workbench routes: a course (v0.6 S1)', () => {
  it('a course opens in Study, on its board, and its views open over it', () => {
    __setFeatureFlagForTests('v05Workbench', true);
    __setFeatureFlagForTests('v04Research', true);
    const board = workbenchLocation(P, null, 'course');
    expect(board.mode).toBe('study');
    expect(encodeLocationToHash(board)).toBe(`#/study/workbench/${P}`);
    const back = decodeLocationFromHash(encodeLocationToHash(board))!;
    expect(isCourseBoardLocation(back)).toBe(true);
    expect(isWorkbenchLocation(back)).toBe(false);
    const library = workbenchLocation(P, { kind: 'library', id: P }, 'course');
    expect(editorInputForLocation(decodeLocationFromHash(encodeLocationToHash(library))!)).toEqual({ kind: 'library', id: P });
    expect(projectMessageLocation(P, 'm1', 'course').mode).toBe('study');
  });
});
