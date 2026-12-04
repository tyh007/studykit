import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOARD_ENTITY_TYPES } from '../../domain/board';
import { ROLE_SYNC_CAPABILITIES, SYNC_REGISTRY, registryJson, roleCan } from './registry';

const SERVER_COPY = resolve(__dirname, '../../../../backend/lib/sync-registry.json');

describe('the sync registry', () => {
  it('the server reads the same rules (run `npm run sync:registry` after changing them)', () => {
    if (process.env.UPDATE_SYNC_REGISTRY === '1') writeFileSync(SERVER_COPY, registryJson());
    expect(readFileSync(SERVER_COPY, 'utf8')).toBe(registryJson());
  });

  it('every synced board type is a real board type; the board record itself stays on the device', () => {
    const boardTypes = Object.keys(SYNC_REGISTRY).filter((t) => t.startsWith('board/')).map((t) => t.slice('board/'.length));
    for (const t of boardTypes) expect(BOARD_ENTITY_TYPES as readonly string[]).toContain(t);
    expect(boardTypes).not.toContain('board');
  });

  it('a supervisor never changes anyone’s work; a viewer writes nothing', () => {
    for (const [type, rule] of Object.entries(SYNC_REGISTRY)) {
      expect(roleCan('viewer', rule.write.create)).toBe(false);
      // The conversation's focus is set by whoever takes part in it (plan §4.6).
      if (type === 'board/conversation') continue;
      if (rule.write.updateOthers) expect(roleCan('supervisor', rule.write.updateOthers)).toBe(false);
      if (rule.write.removeOthers) expect(roleCan('supervisor', rule.write.removeOthers)).toBe(false);
    }
    expect(roleCan('supervisor', 'contribution.read')).toBe(true);
    expect(ROLE_SYNC_CAPABILITIES.viewer).toEqual([]);
  });
});
