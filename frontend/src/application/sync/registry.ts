/**
 * v0.6 W3 (ADR-005 §6): one table of rules for every type that syncs
 * between members of a shared project.
 *
 * The same rules run on both sides: here (before a write leaves the
 * device, and when a remote write is applied) and on the server, which
 * reads `backend/lib/sync-registry.json`. That file is written from this
 * one (`npm run sync:registry`), and a test fails when the two differ.
 * So the table is plain data, with no functions.
 *
 *   conflict      lww          the last write the server accepts wins
 *                 append-only  never changed once written (may be removed
 *                              by whoever may remove it)
 *                 locked-text  like lww, but a write made from an older
 *                              version by someone else is kept aside as
 *                              a conflict instead of replacing the text
 *   monotonic     values a field never goes back from (a reveal, an
 *                 overturned decision)
 *   immutable     fields fixed at creation
 *   write         the capability needed to create, change one's own,
 *                 change someone else's, and remove
 *   scope         how a payload names its project: an envelope
 *                 (`container`), a `projectId`, or a list `projectIds`
 *
 * Who wrote a record is decided by the server (the authenticated caller
 * of the first accepted write), never by the payload. A payload that
 * claims another author is refused.
 *
 * Private records (`visibility: 'private'`) never leave the device.
 */

/** What a role may do; checked by the server and by the client before pushing. */
export const SYNC_CAPABILITIES = [
  'board.contribute', // add and change one's own cards, groups, lines
  'board.edit', // change or remove anyone's
  'conversation.post',
  'decision.make',
  'memory.team.confirm',
  'skill.share',
  'claim.create',
  'claim.update',
  'evidence.create',
  'evidence.verify',
  'contribution.read',
  'lock.text',
  'output.create', // write and change the project's writing (W4, plan §7.6)
  'course.settings', // v0.6 S5: the course's answer style default (the teacher: owner only)
] as const;
export type SyncCapability = (typeof SYNC_CAPABILITIES)[number];

export const SYNC_ROLES = ['owner', 'editor', 'commenter', 'viewer', 'supervisor'] as const;
export type SyncRole = (typeof SYNC_ROLES)[number];

/**
 * ADR-005 §9. The supervisor (导师 / 老师) reads shared content and
 * contribution records, comments and posts, but never changes anyone's
 * work and never sees private records.
 */
export const ROLE_SYNC_CAPABILITIES: Readonly<Record<SyncRole, readonly SyncCapability[]>> = {
  owner: [...SYNC_CAPABILITIES],
  editor: [
    'board.contribute',
    'board.edit',
    'conversation.post',
    'decision.make',
    'memory.team.confirm',
    'skill.share',
    'claim.create',
    'claim.update',
    'evidence.create',
    'evidence.verify',
    'lock.text',
    'output.create',
  ],
  commenter: ['board.contribute', 'conversation.post'],
  viewer: [],
  supervisor: ['conversation.post', 'skill.share', 'contribution.read'],
};

export type ConflictPolicy = 'lww' | 'append-only' | 'locked-text';

export interface MonotonicRule {
  readonly field: string;
  /** `set-once`: once set, never cleared or changed. `final`: once `value`, never anything else. */
  readonly kind: 'set-once' | 'final';
  readonly value?: string;
}

export interface WriteRule {
  readonly create: SyncCapability;
  readonly updateOwn: SyncCapability;
  /** Absent: only the author may change it. */
  readonly updateOthers?: SyncCapability;
  readonly removeOwn: SyncCapability;
  /** Absent: only the author may remove it. */
  readonly removeOthers?: SyncCapability;
}

export type ScopeRule = 'container' | 'projectId' | 'projectIds';

export interface SyncRule {
  readonly conflict: ConflictPolicy;
  readonly scope: ScopeRule;
  readonly write: WriteRule;
  readonly immutable: readonly string[];
  readonly monotonic: readonly MonotonicRule[];
  readonly maxPayloadBytes: number;
}

const KIB = 1024;
const ENVELOPE_IMMUTABLE = ['id', 'container', 'createdBy', 'createdAt'];

const own = (cap: SyncCapability, others?: SyncCapability): WriteRule => ({
  create: cap,
  updateOwn: cap,
  ...(others ? { updateOthers: others } : {}),
  removeOwn: cap,
  ...(others ? { removeOthers: others } : {}),
});

/**
 * Synced types, as `namespace/type`. Not here, so never synced: the
 * board record itself (viewport and lens are each person's own view;
 * every device derives the same board id), personal containers (W7),
 * and anything not yet shared in v0.6.
 */
export const SYNC_REGISTRY: Readonly<Record<string, SyncRule>> = {
  'board/item': {
    conflict: 'lww',
    scope: 'container',
    write: own('board.contribute', 'board.edit'),
    immutable: [...ENVELOPE_IMMUTABLE, 'ref'],
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/free_card': {
    conflict: 'locked-text',
    scope: 'container',
    write: own('board.contribute', 'board.edit'),
    // W5: a card written in a "writing alone" area stays in it.
    immutable: [...ENVELOPE_IMMUTABLE, 'aloneIn'],
    monotonic: [],
    maxPayloadBytes: 64 * KIB,
  },
  'board/group': {
    conflict: 'lww',
    scope: 'container',
    write: own('board.contribute', 'board.edit'),
    // W5: who started a "writing alone" area is fixed; its reveal is one-way.
    immutable: [...ENVELOPE_IMMUTABLE, 'aloneBy'],
    monotonic: [{ field: 'revealedAt', kind: 'set-once' }],
    maxPayloadBytes: 16 * KIB,
  },
  'board/link': {
    conflict: 'lww',
    scope: 'container',
    write: own('board.contribute', 'board.edit'),
    immutable: [...ENVELOPE_IMMUTABLE, 'from', 'to'],
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/snapshot': {
    conflict: 'append-only',
    scope: 'container',
    write: { create: 'board.edit', updateOwn: 'board.edit', removeOwn: 'board.edit', removeOthers: 'board.edit' },
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 256 * KIB,
  },
  'board/conversation': {
    conflict: 'lww',
    scope: 'container',
    // One per project, derived id: the focus is set by whoever is talking.
    write: { create: 'conversation.post', updateOwn: 'conversation.post', updateOthers: 'conversation.post', removeOwn: 'board.edit', removeOthers: 'board.edit' },
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/message': {
    conflict: 'append-only',
    scope: 'container',
    write: own('conversation.post', 'board.edit'),
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 256 * KIB,
  },
  'board/mark': {
    conflict: 'append-only',
    scope: 'container',
    write: own('conversation.post'),
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/draft_outcome': {
    conflict: 'append-only',
    scope: 'container',
    write: own('board.contribute'),
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/verdict': {
    conflict: 'append-only',
    scope: 'container',
    write: own('conversation.post'),
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'board/decision': {
    conflict: 'lww',
    scope: 'container',
    write: own('decision.make', 'decision.make'),
    immutable: ENVELOPE_IMMUTABLE,
    // An overturned decision stays overturned; a new one replaces it.
    monotonic: [{ field: 'status', kind: 'final', value: 'overturned' }],
    maxPayloadBytes: 64 * KIB,
  },
  'board/skill': {
    conflict: 'lww',
    scope: 'container',
    write: own('skill.share'),
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 128 * KIB,
  },
  'board/memory': {
    conflict: 'lww',
    scope: 'container',
    // Anyone who posts may propose team memory; confirming or changing it needs memory.team.confirm.
    write: { create: 'conversation.post', updateOwn: 'memory.team.confirm', updateOthers: 'memory.team.confirm', removeOwn: 'memory.team.confirm', removeOthers: 'memory.team.confirm' },
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 64 * KIB,
  },
  // v0.6 S5 (D2): only the course's owner sets how the AI answers by default.
  'board/course_setting': {
    conflict: 'lww',
    scope: 'container',
    write: { create: 'course.settings', updateOwn: 'course.settings', updateOthers: 'course.settings', removeOwn: 'course.settings', removeOthers: 'course.settings' },
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 4 * KIB,
  },
  // Memory P2: the tidy-up writes and undoes the project's memory, so it needs the right to change it.
  'board/tidy_run': {
    conflict: 'lww',
    scope: 'container',
    write: { create: 'memory.team.confirm', updateOwn: 'memory.team.confirm', updateOthers: 'memory.team.confirm', removeOwn: 'memory.team.confirm', removeOthers: 'memory.team.confirm' },
    immutable: ENVELOPE_IMMUTABLE,
    monotonic: [],
    maxPayloadBytes: 256 * KIB,
  },
  'research/claim': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('claim.create', 'claim.update'),
    immutable: ['id', 'projectId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 64 * KIB,
  },
  'research/evidence': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('evidence.create', 'evidence.verify'),
    immutable: ['id', 'projectId', 'workId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 64 * KIB,
  },
  'research/link': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('claim.update', 'claim.update'),
    immutable: ['id', 'projectId', 'claimId', 'evidenceId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'research/work': {
    conflict: 'lww',
    scope: 'projectIds',
    // A source's details; its PDF stays on the device that has it.
    write: own('evidence.create', 'evidence.create'),
    immutable: ['id', 'createdBy'],
    monotonic: [],
    maxPayloadBytes: 64 * KIB,
  },
  // v0.6 W4 (plan §7.6): writing. Anyone who may write can change any
  // paragraph, one person at a time (the paragraph lock, on the socket);
  // a paragraph changed meanwhile by someone else is kept aside for the
  // writer to choose, never overwritten. Where a paragraph came from
  // (`origin`, P6a) is fixed when it is written.
  'research/output': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('output.create', 'output.create'),
    immutable: ['id', 'projectId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'research/output_section': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('output.create', 'output.create'),
    immutable: ['id', 'projectId', 'outputId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 16 * KIB,
  },
  'research/output_statement': {
    conflict: 'locked-text',
    scope: 'projectId',
    write: own('output.create', 'output.create'),
    immutable: ['id', 'projectId', 'outputId', 'createdBy', 'createdAt', 'authorType'],
    monotonic: [{ field: 'origin', kind: 'set-once' }],
    maxPayloadBytes: 64 * KIB,
  },
  'research/statement_support': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('output.create', 'output.create'),
    immutable: ['id', 'projectId', 'outputId', 'statementId', 'ref', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 8 * KIB,
  },
  'research/statement_citation': {
    conflict: 'lww',
    scope: 'projectId',
    write: own('output.create', 'output.create'),
    immutable: ['id', 'projectId', 'outputId', 'statementId', 'workId', 'createdBy', 'createdAt'],
    monotonic: [],
    maxPayloadBytes: 8 * KIB,
  },
};

export type SyncType = keyof typeof SYNC_REGISTRY;

export function syncRule(type: string): SyncRule | null {
  return Object.prototype.hasOwnProperty.call(SYNC_REGISTRY, type) ? SYNC_REGISTRY[type]! : null;
}

export function roleCan(role: string, capability: SyncCapability): boolean {
  const caps = (ROLE_SYNC_CAPABILITIES as Record<string, readonly SyncCapability[] | undefined>)[role];
  return Boolean(caps?.includes(capability));
}

/** The JSON the server reads. Stable key order, so the file only changes when the rules do. */
export function registryJson(): string {
  return `${JSON.stringify({ version: 1, capabilities: SYNC_CAPABILITIES, roles: ROLE_SYNC_CAPABILITIES, types: SYNC_REGISTRY }, null, 2)}\n`;
}
