/**
 * v0.6 W3 (ADR-005 §6): the server side of generic entity sync.
 *
 * Every `entity-saved` / `entity-removed` op is checked against one rule
 * table, `sync-registry.json`, written from the client's
 * `application/sync/registry.ts` (a client test fails when they differ).
 * So client and server apply the same rules, and a new synced type is
 * one entry in that table, not new server code.
 *
 * The checks read the current state of the record (`collab_entities`),
 * not the history, so each is O(1). Who wrote a record is the server's
 * record of the first accepted write, never what the payload says.
 */

const registry = require('./sync-registry.json');

function ruleFor(type) {
  return Object.prototype.hasOwnProperty.call(registry.types, type) ? registry.types[type] : null;
}

function roleCan(role, capability) {
  const caps = registry.roles[role];
  return Array.isArray(caps) && caps.includes(capability);
}

/** The project a payload says it belongs to, by the type's scope rule. */
function inProject(rule, entity, projectId) {
  switch (rule.scope) {
    case 'container':
      return Boolean(entity.container && entity.container.id === projectId && (entity.container.kind === 'project' || entity.container.kind === 'course'));
    case 'projectId':
      return entity.projectId === projectId;
    case 'projectIds':
      return Array.isArray(entity.projectIds) && entity.projectIds.includes(projectId);
    default:
      return false;
  }
}

/** The user a payload names as its last writer, by scope (envelope or plain stamp). */
function claimedWriter(rule, entity) {
  if (rule.scope === 'container') return entity.updatedBy && typeof entity.updatedBy === 'object' ? entity.updatedBy.userId : undefined;
  return entity.updatedBy;
}

/** The user a new record names as its author. An import may credit someone else (it is marked as one). */
function claimedAuthorProblem(rule, entity, userId) {
  if (rule.scope !== 'container') {
    return entity.createdBy === undefined || entity.createdBy === userId ? null : 'a new record must name you as its author';
  }
  const by = entity.createdBy;
  if (!by || typeof by !== 'object' || typeof by.userId !== 'string') return 'author missing';
  if (by.kind === 'import') return null;
  return by.userId === userId ? null : 'a new record must name you as its author';
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Check a save. `current` is the stored state:
 *   { payload, createdByUserId, lastActorUserId, lastSeq, deleted } or null.
 * `baseRev` is the seq the writer last saw for this record (or null).
 *
 * Returns { reject: reason } or { effect: 'apply' | 'conflict' | 'unchanged' }.
 */
function checkSave({ type, entity, rawBytes, role, userId, projectId, current, baseRev }) {
  const rule = ruleFor(type);
  if (!rule) return { reject: `${type} does not sync` };
  if (rawBytes > rule.maxPayloadBytes) return { reject: `payload exceeds ${Math.round(rule.maxPayloadBytes / 1024)} KiB` };
  if (!entity || typeof entity !== 'object' || Array.isArray(entity)) return { reject: 'invalid payload' };
  if (typeof entity.id !== 'string' || entity.id.length === 0 || entity.id.length > 200) return { reject: 'id missing' };
  if (!inProject(rule, entity, projectId)) return { reject: 'payload belongs to another project' };
  if (entity.visibility === 'private') return { reject: 'private records are not synced' };
  if (claimedWriter(rule, entity) !== userId) return { reject: 'the record must name you as its last writer' };

  const exists = current && !current.deleted;
  if (!exists) {
    if (!roleCan(role, rule.write.create)) return { reject: `role ${role} cannot add ${type}` };
    const authorProblem = claimedAuthorProblem(rule, entity, userId);
    if (authorProblem) return { reject: authorProblem };
    return { effect: 'apply' };
  }

  const before = current.payload;
  if (same(before, entity)) return { effect: 'unchanged' };
  if (rule.conflict === 'append-only') return { reject: `a ${type.split('/')[1]} cannot be changed once written` };
  const isOwn = current.createdByUserId === userId;
  const cap = isOwn ? rule.write.updateOwn : rule.write.updateOthers;
  if (!cap) return { reject: `only its author can change this ${type.split('/')[1]}` };
  if (!roleCan(role, cap)) return { reject: `role ${role} cannot change ${isOwn ? 'its own' : "someone else's"} ${type}` };
  for (const field of rule.immutable) {
    if (!same(before[field], entity[field])) return { reject: `${field} cannot change` };
  }
  for (const m of rule.monotonic) {
    if (m.kind === 'set-once' && before[m.field] !== undefined && before[m.field] !== null && !same(before[m.field], entity[m.field])) {
      return { reject: `${m.field} cannot change once set` };
    }
    if (m.kind === 'final' && before[m.field] === m.value && entity[m.field] !== m.value) {
      return { reject: `${m.field} cannot go back from ${m.value}` };
    }
  }
  if (
    rule.conflict === 'locked-text' &&
    baseRev !== null &&
    baseRev !== undefined &&
    Number(baseRev) !== Number(current.lastSeq) &&
    current.lastActorUserId !== userId
  ) {
    // Someone else changed it since this writer last saw it: keep both, overwrite nothing.
    return { effect: 'conflict' };
  }
  return { effect: 'apply' };
}

/** Check a removal. Returns { reject } or { effect: 'apply' | 'unchanged' }. */
function checkRemove({ type, role, userId, current }) {
  const rule = ruleFor(type);
  if (!rule) return { reject: `${type} does not sync` };
  if (!current || current.deleted) return { effect: 'unchanged' };
  const isOwn = current.createdByUserId === userId;
  const cap = isOwn ? rule.write.removeOwn : rule.write.removeOthers;
  if (!cap) return { reject: `only its author can remove this ${type.split('/')[1]}` };
  if (!roleCan(role, cap)) return { reject: `role ${role} cannot remove ${isOwn ? 'its own' : "someone else's"} ${type}` };
  return { effect: 'apply' };
}

module.exports = { registry, ruleFor, roleCan, checkSave, checkRemove };
