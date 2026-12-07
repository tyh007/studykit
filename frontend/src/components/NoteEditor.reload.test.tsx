/**
 * Opening a lecture must never overwrite its notes with the empty editor.
 * It did right after the app started: the device id arrived after the
 * editor, the unmount-flush re-ran with the editor still empty, and the
 * saved notes were deleted.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../lib/db';
import { useStore } from '../store/useStore';
import type { NoteBlock } from '../types';
import NoteEditor from './NoteEditor';

const LECTURE = 'lec-reload';
const MODULE = 'mod-reload';

function paragraph(id: string, text: string): NoteBlock {
  return {
    id,
    lecture_id: LECTURE,
    module_id: MODULE,
    block_type: 'paragraph',
    content_json: {
      schema_version: '1.0', type: 'paragraph', attrs: {},
      content: [{ type: 'text', text }], plain_text: text,
      export_hints: {}, accessibility: {},
    },
    source_links_json: {},
    sort_order: 0,
    created_by_device_id: 'dev-old',
    version: 1,
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
  } as unknown as NoteBlock;
}

const liveBlocks = () => db.noteBlocks.where('lecture_id').equals(LECTURE).filter((b) => !b.deleted_at).toArray();

afterEach(async () => {
  cleanup();
  await db.noteBlocks.where('lecture_id').equals(LECTURE).delete();
});

describe('opening a lecture right after start', () => {
  it('keeps the saved notes when the device id arrives after the editor', async () => {
    await db.noteBlocks.put(paragraph('b1', 'Slow-wave sleep replays new memories.'));
    useStore.setState({ selectedModuleId: MODULE, deviceId: '' } as never);

    render(<NoteEditor lectureId={LECTURE} />);
    // The device id is set while the notes are still loading.
    act(() => useStore.setState({ deviceId: 'dev-new' } as never));
    await act(async () => new Promise((r) => setTimeout(r, 300)));

    const live = await liveBlocks();
    expect(live.map((b) => (b.content_json as { plain_text?: string }).plain_text)).toEqual(['Slow-wave sleep replays new memories.']);
  });
});
