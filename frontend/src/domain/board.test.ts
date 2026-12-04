import { describe, expect, it } from 'vitest';
import {
  boardIdFor,
  checkBoardConsistency,
  checkBoardEntity,
  itemIdFor,
  type BoardItem,
  type BoardRecords,
} from './board';
import { freeRef, knowledgeRef } from './canvas';
import {
  checkEntityMeta,
  containerKey,
  isEntityContainer,
  newEntityMeta,
  personalContainer,
  userActor,
} from './entityMeta';
import { isTextValue, plainText, readText, writeText, type TextValue } from './text';
import { courseContainer, isContainerRef, projectContainer } from './workspace';

const P = projectContainer(null, 'p1');
const ME = userActor('u1');
const AT = '2026-12-02T10:00:00.000Z';
const meta = (id: string) => newEntityMeta({ id, container: P, actor: ME, now: AT });

describe('text seam', () => {
  it('round-trips and stores as plain JSON', () => {
    const v = writeText(null, 'hello', ME);
    expect(readText(v)).toBe('hello');
    expect(JSON.parse(JSON.stringify(v))).toEqual({ kind: 'plain', text: 'hello' });
    expect(isTextValue(JSON.parse(JSON.stringify(v)))).toBe(true);
    expect(isTextValue({ kind: 'plain', text: 3 })).toBe(false);
    expect(isTextValue('hello')).toBe(false);
  });

  it('cannot be read any way but readText (a type error, checked by tsc)', () => {
    const v: TextValue = plainText('secret');
    // @ts-expect-error — `.text` is deliberately invisible outside domain/text.ts
    const direct: unknown = v.text;
    expect(direct).toBe('secret');
  });
});

describe('containers and envelope', () => {
  it('a personal container is an entity container but never a navigation container', () => {
    const mine = personalContainer(null, 'me');
    expect(isEntityContainer(mine)).toBe(true);
    expect(isContainerRef(mine)).toBe(false);
    expect(isEntityContainer({ ...mine, mode: 'research' })).toBe(false);
    expect(isEntityContainer(courseContainer(null, 'c1'))).toBe(true);
  });

  it('container keys tell kinds and workspaces apart', () => {
    expect(containerKey(projectContainer(null, 'x'))).not.toBe(containerKey(courseContainer(null, 'x')));
    expect(containerKey(projectContainer('ws1', 'x'))).not.toBe(containerKey(projectContainer(null, 'x')));
  });

  it('new records are shared by default and always private in a personal container', () => {
    expect(meta('a').visibility).toBe('shared');
    const mine = newEntityMeta({ id: 'b', container: personalContainer(null, 'me'), actor: ME, now: AT, visibility: 'shared' });
    expect(mine.visibility).toBe('private');
  });

  it('checks actors of every kind', () => {
    const ok = (createdBy: unknown) => checkEntityMeta({ ...meta('a'), createdBy }).length === 0;
    expect(ok({ kind: 'ai', userId: 'u1', provider: 'anthropic', model: 'm' })).toBe(true);
    expect(ok({ kind: 'ai', userId: 'u1' })).toBe(false);
    expect(ok({ kind: 'agent', userId: 'u1', agentName: 'mcp' })).toBe(true);
    expect(ok({ kind: 'user', userId: '' })).toBe(false);
    expect(ok({ kind: 'robot', userId: 'u1' })).toBe(false);
  });
});

describe('board records', () => {
  const item = (ref = freeRef('fc1')): BoardItem => ({
    ...meta(itemIdFor(P, ref)), ref, x: 0, y: 0, w: 100, h: 50, z: 1, collapsed: false, excerptsDocked: true,
  });

  it('accepts well-formed records of every type', () => {
    expect(checkBoardEntity('board', { ...meta(boardIdFor(P)), viewport: { x: 0, y: 0, zoom: 1 }, lens: 'board', regions: [] })).toEqual([]);
    expect(checkBoardEntity('item', item())).toEqual([]);
    expect(checkBoardEntity('free_card', { ...meta('fc1'), text: plainText('x'), hintRole: 'question' })).toEqual([]);
    expect(checkBoardEntity('group', { ...meta('g1'), name: 'Methods', bounds: { x: 0, y: 0, w: 10, h: 10 } })).toEqual([]);
    expect(checkBoardEntity('link', { ...meta('l1'), from: freeRef('a'), to: freeRef('b'), style: 'arrow', semanticRef: { type: 'link', id: 'rl1' } })).toEqual([]);
    expect(checkBoardEntity('snapshot', { ...meta('s1'), takenAt: AT, label: 'Week 1', items: [{ ref: freeRef('a'), x: 1, y: 2 }], decisionIds: [], headSeq: null })).toEqual([]);
  });

  it('rejects bad numbers, unknown kinds and self-links', () => {
    expect(checkBoardEntity('item', { ...item(), x: Infinity })).not.toEqual([]);
    expect(checkBoardEntity('item', { ...item(), w: 0 })).not.toEqual([]);
    expect(checkBoardEntity('board', { ...meta('b'), viewport: { x: 0, y: 0, zoom: 100 }, lens: 'board', regions: [] })).not.toEqual([]);
    expect(checkBoardEntity('free_card', { ...meta('fc1'), text: 'raw string', hintRole: 'free' })).not.toEqual([]);
    expect(checkBoardEntity('link', { ...meta('l1'), from: freeRef('a'), to: freeRef('a'), style: 'line' })).toContain('a link needs two different cards');
    expect(checkBoardEntity('link', { ...meta('l1'), from: freeRef('a'), to: freeRef('b'), style: 'line', semanticRef: { type: 'claim', id: 'x' } })).not.toEqual([]);
    expect(checkBoardEntity('item', null)).toEqual(['record must be an object']);
  });

  it('whole-board rules name each problem', () => {
    const records = (over: Partial<BoardRecords>): BoardRecords => ({
      board: null, items: new Map(), freeCards: new Map(), groups: new Map(), links: new Map(), snapshots: new Map(), ...over,
    });
    const claim = knowledgeRef('c1', 'claim');
    expect(checkBoardConsistency(P, records({ items: new Map([['x', item(freeRef('ghost'))]]) })))
      .toEqual([expect.stringMatching(/free card ghost, which does not exist/)]);
    expect(checkBoardConsistency(P, records({ items: new Map([['x', { ...item(claim), id: 'wrong' }]]) })))
      .toEqual([expect.stringMatching(/must have id/)]);
    expect(checkBoardConsistency(P, records({ items: new Map([['x', item(claim)]]) }))).toEqual([]);
  });
});
