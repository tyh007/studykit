/**
 * StudyKit v0.6 — board commands: one list of what can be done to a board
 * (AI agent plan §7 "统一的白板动作入口").
 *
 * People use the board through its interface, which calls the use cases
 * directly. The AI (tool calls) and outside agents (MCP) will act through
 * these commands instead: plain data in, the same use cases underneath,
 * and every write recorded in the board's history under the actor in
 * `deps`, so a whole task can be taken back as one step.
 *
 * What a command cannot do here: verify (relate an excerpt to a point),
 * decide, remember, or speak in the conversation. Those need a person's
 * confirmation and come with the two-tier rules (plan §2).
 */

import type { Bounds, FreeCardMark } from '../../domain/board';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { EntityContainer } from '../../domain/entityMeta';
import type { BoardHistory } from './boardHistory';
import {
  addFreeCard,
  addGroup,
  connect,
  disconnect,
  editFreeCardText,
  itemsInside,
  moveGroup,
  moveItems,
  placeObject,
  removeGroup,
  removeItems,
  renameGroup,
  resizeItem,
  setItemCollapsed,
  type BoardDeps,
  type ItemMove,
} from './boardUseCases';

export type BoardCommand =
  | { readonly op: 'add_card'; readonly x: number; readonly y: number; readonly text?: string; readonly mark?: FreeCardMark }
  | { readonly op: 'place'; readonly ref: CanvasObjectRef; readonly x: number; readonly y: number }
  | { readonly op: 'move'; readonly moves: readonly ItemMove[] }
  | { readonly op: 'resize'; readonly itemId: string; readonly w: number; readonly h: number }
  | { readonly op: 'collapse'; readonly itemId: string; readonly collapsed: boolean }
  | { readonly op: 'edit_text'; readonly cardId: string; readonly text: string }
  | { readonly op: 'remove'; readonly itemIds: readonly string[] }
  | { readonly op: 'connect'; readonly from: CanvasObjectRef; readonly to: CanvasObjectRef }
  | { readonly op: 'disconnect'; readonly linkId: string }
  | { readonly op: 'add_group'; readonly bounds: Bounds; readonly name?: string }
  | { readonly op: 'rename_group'; readonly groupId: string; readonly name: string }
  | { readonly op: 'move_group'; readonly groupId: string; readonly dx: number; readonly dy: number }
  | { readonly op: 'remove_group'; readonly groupId: string };

export type BoardCommandOp = BoardCommand['op'];

export const BOARD_COMMAND_OPS: readonly BoardCommandOp[] = [
  'add_card',
  'place',
  'move',
  'resize',
  'collapse',
  'edit_text',
  'remove',
  'connect',
  'disconnect',
  'add_group',
  'rename_group',
  'move_group',
  'remove_group',
];

/** What a command made, for the caller to refer to in later commands. */
export type BoardCommandResult =
  | { readonly op: 'add_card'; readonly cardId: string; readonly itemId: string }
  | { readonly op: 'place'; readonly itemId: string }
  | { readonly op: 'connect'; readonly linkId: string }
  | { readonly op: 'add_group'; readonly groupId: string }
  | { readonly op: Exclude<BoardCommandOp, 'add_card' | 'place' | 'connect' | 'add_group'> };

/** Run one command with `deps` (whose repository may be recording). */
export async function runBoardCommand(deps: BoardDeps, container: EntityContainer, command: BoardCommand): Promise<BoardCommandResult> {
  switch (command.op) {
    case 'add_card': {
      const { card, item } = await addFreeCard(deps, container, { x: command.x, y: command.y, text: command.text ?? '', ...(command.mark ? { mark: command.mark } : {}) });
      return { op: 'add_card', cardId: card.id, itemId: item.id };
    }
    case 'place': {
      const item = await placeObject(deps, container, command.ref, { x: command.x, y: command.y });
      return { op: 'place', itemId: item.id };
    }
    case 'move':
      await moveItems(deps, container, command.moves);
      return { op: 'move' };
    case 'resize':
      await resizeItem(deps, container, command.itemId, { w: command.w, h: command.h });
      return { op: 'resize' };
    case 'collapse':
      await setItemCollapsed(deps, container, command.itemId, command.collapsed);
      return { op: 'collapse' };
    case 'edit_text':
      await editFreeCardText(deps, container, command.cardId, command.text);
      return { op: 'edit_text' };
    case 'remove':
      await removeItems(deps, container, command.itemIds);
      return { op: 'remove' };
    case 'connect': {
      const link = await connect(deps, container, { from: command.from, to: command.to });
      return { op: 'connect', linkId: link.id };
    }
    case 'disconnect':
      await disconnect(deps, container, command.linkId);
      return { op: 'disconnect' };
    case 'add_group': {
      const group = await addGroup(deps, container, { bounds: command.bounds, ...(command.name !== undefined ? { name: command.name } : {}) });
      return { op: 'add_group', groupId: group.id };
    }
    case 'rename_group':
      await renameGroup(deps, container, command.groupId, command.name);
      return { op: 'rename_group' };
    case 'move_group': {
      const state = await deps.repository.load(container);
      const group = state.groups.find((g) => g.id === command.groupId);
      const inside = group ? itemsInside(group.bounds, state.items) : [];
      await moveGroup(deps, container, command.groupId, { dx: command.dx, dy: command.dy }, inside);
      return { op: 'move_group' };
    }
    case 'remove_group':
      await removeGroup(deps, container, command.groupId);
      return { op: 'remove_group' };
  }
}

export interface BoardCommandsOutcome {
  /** The history step to take the whole task back; null when nothing changed. */
  readonly stepId: string | null;
  readonly results: readonly BoardCommandResult[];
  /** Set when a command failed; the commands before it stay done (and undoable). */
  readonly error?: { readonly index: number; readonly message: string };
}

/**
 * Run commands in order as one undoable step: what an AI task or an
 * agent does is taken back together. Stops at the first failure.
 */
export async function runBoardCommands(
  history: BoardHistory,
  deps: BoardDeps,
  container: EntityContainer,
  commands: readonly BoardCommand[],
  label?: string,
): Promise<BoardCommandsOutcome> {
  const run = history.begin(deps, container, label);
  const results: BoardCommandResult[] = [];
  let error: BoardCommandsOutcome['error'];
  for (const [index, command] of commands.entries()) {
    try {
      results.push(await runBoardCommand(run.deps, container, command));
    } catch (e) {
      error = { index, message: e instanceof Error ? e.message : String(e) };
      break;
    }
  }
  const stepId = run.end();
  return { stepId, results, ...(error ? { error } : {}) };
}
