/**
 * The board as React state: opens it (creating the board record the
 * first time) and follows every commit. The repository is the only
 * source of truth; nothing here keeps a second copy of the data.
 */

import React from 'react';
import { openBoard, type BoardDeps } from '../../application/board/boardUseCases';
import { containerKey, type EntityContainer } from '../../domain/entityMeta';
import type { BoardState } from '../../repositories/board';

export type BoardLoad =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly state: BoardState }
  | { readonly status: 'failed'; readonly message: string };

export function useBoardState(deps: BoardDeps, container: EntityContainer): BoardLoad {
  const [load, setLoad] = React.useState<BoardLoad>({ status: 'loading' });
  const key = containerKey(container);
  const { repository } = deps;
  const depsRef = React.useRef(deps);
  depsRef.current = deps;
  const containerRef = React.useRef(container);
  containerRef.current = container;

  React.useEffect(() => {
    let live = true;
    setLoad({ status: 'loading' });
    const unsubscribe = repository.subscribe(containerRef.current, (state) => {
      if (live) setLoad({ status: 'ready', state });
    });
    openBoard(depsRef.current, containerRef.current).then(
      (state) => {
        if (!live) return;
        // A commit may already have published a newer state.
        setLoad((prev) => (prev.status === 'ready' && prev.state.revision >= state.revision ? prev : { status: 'ready', state }));
      },
      (error: unknown) => {
        if (live) setLoad({ status: 'failed', message: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      live = false;
      unsubscribe();
    };
  }, [repository, key]);

  return load;
}
