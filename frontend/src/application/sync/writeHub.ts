/**
 * v0.6 W3: where the repositories report committed writes for sync.
 *
 * Kept tiny and free of imports on purpose: the repositories are built
 * on the first screen, the sync engine (`entitySync`) loads later and
 * only for shared projects. Writes reported before it is attached wait
 * here (bounded), so none is missed while it loads.
 */

import type { RecordedWrite, WriteRecorder } from '../../repositories/board';
import type { ResearchWrite } from './researchRecording';

/** The op kinds of generic shared-record sync (ADR-005 §6). */
export const ENTITY_OP_KINDS: readonly string[] = ['entity-saved', 'entity-removed', 'entity-conflict'];

export interface WriteSink {
  board(write: RecordedWrite): void;
  research(writes: readonly ResearchWrite[]): void;
}

const MAX_WAITING = 2000;
let sink: WriteSink | null = null;
const waiting: ({ kind: 'board'; write: RecordedWrite } | { kind: 'research'; writes: readonly ResearchWrite[] })[] = [];

function wait(entry: (typeof waiting)[number]): void {
  waiting.push(entry);
  if (waiting.length > MAX_WAITING) waiting.splice(0, waiting.length - MAX_WAITING);
}

/** The board repository's recorder. */
export const boardWriteRecorder: WriteRecorder = {
  recordWrite(write) {
    // Another member's write being applied is never sent back.
    if (write.origin === 'remote') return;
    if (sink) sink.board(write);
    else wait({ kind: 'board', write });
  },
};

export function reportResearchWrites(writes: readonly ResearchWrite[]): void {
  if (sink) sink.research(writes);
  else wait({ kind: 'research', writes });
}

/** Attach the sync engine (or detach with null). Writes that waited go first. */
export function setWriteSink(next: WriteSink | null): void {
  sink = next;
  if (!next) return;
  for (const entry of waiting.splice(0)) {
    if (entry.kind === 'board') next.board(entry.write);
    else next.research(entry.writes);
  }
}
