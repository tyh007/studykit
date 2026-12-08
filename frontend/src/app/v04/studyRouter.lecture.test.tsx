/**
 * Reloading a lecture's address showed the "welcome" page: the lecture
 * view reads the v0.3 store's selection, which only a click had set.
 */

import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAppLocation } from '../../domain/workspace';
import { useStore } from '../../store/useStore';
import { useLectureFromLocation } from './studyRouter';

describe('a lecture address opened directly', () => {
  it('selects its course and lecture', () => {
    useStore.setState({ selectedModuleId: null, selectedLectureId: null } as never);
    const location = makeAppLocation({
      mode: 'study',
      surface: 'lecture',
      container: { workspaceId: null, mode: 'study', kind: 'course', id: 'mod-1' },
      surfaceId: 'lec-1',
    });
    renderHook(() => useLectureFromLocation(location));
    expect(useStore.getState()).toMatchObject({ selectedModuleId: 'mod-1', selectedLectureId: 'lec-1' });
  });

  it('leaves the selection alone elsewhere', () => {
    useStore.setState({ selectedModuleId: 'mod-2', selectedLectureId: 'lec-2' } as never);
    renderHook(() => useLectureFromLocation(makeAppLocation({ mode: 'study', surface: 'study-home' })));
    expect(useStore.getState()).toMatchObject({ selectedModuleId: 'mod-2', selectedLectureId: 'lec-2' });
  });
});
