/**
 * v0.6 W3 (ADR-005 §7): a hash chain over each project's op log.
 *
 * Every stored op gets
 *
 *   hash = SHA-256 of the JSON array
 *          [projectId, seq, prevHash, kind, entityType, entityId,
 *           payloadSha256, actorUserId, clientId, receivedAt]
 *
 * with hex strings for hashes, '' for absent values and `receivedAt` as
 * an ISO string with milliseconds (the server's clock). A JSON array is
 * used instead of plain concatenation so no two inputs can run into
 * each other. The first op's `prevHash` is the project's genesis hash.
 *
 * The chain covers the payload's hash, not the payload: content can be
 * erased (a deletion request) and the chain still verifies, showing
 * that entry as "content removed".
 *
 * Limitation, as in the ADR: this detects changes made after someone
 * has seen a head; it cannot stop whoever runs the server from
 * rewriting the whole chain before anyone looks.
 */

const crypto = require('crypto');

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Hash of a payload as stored (its exact bytes). */
function payloadSha256(payloadJson) {
  return sha256Hex(payloadJson);
}

function iso(value) {
  if (value instanceof Date) return value.toISOString();
  return new Date(value).toISOString();
}

/** The chain's starting point for a project. */
function genesisHash(projectId, createdAt) {
  return sha256Hex(JSON.stringify(['studykit-genesis', projectId, iso(createdAt)]));
}

function chainHash(entry) {
  return sha256Hex(
    JSON.stringify([
      entry.projectId,
      Number(entry.seq),
      entry.prevHash,
      entry.kind,
      entry.entityType || '',
      entry.entityId || '',
      entry.payloadSha256,
      entry.actorUserId || '',
      entry.clientId,
      iso(entry.receivedAt),
    ]),
  );
}

/**
 * Check a run of entries (ordered by seq, no gaps) against the chain.
 * `prevHash` is the hash before the first entry. A row whose payload is
 * still stored must match its recorded payload hash; an erased payload
 * (null) is allowed.
 *
 * Returns { ok: true, head } or { ok: false, seq, problem }.
 */
function verifyEntries(entries, prevHash, firstSeq) {
  let prev = prevHash;
  let expected = firstSeq;
  for (const e of entries) {
    const seq = Number(e.seq);
    if (seq !== expected) return { ok: false, seq: expected, problem: 'an entry is missing' };
    if (e.payloadJson !== null && e.payloadJson !== undefined && payloadSha256(e.payloadJson) !== e.payloadSha256) {
      return { ok: false, seq, problem: 'the content was changed' };
    }
    if (e.prevHash !== prev) return { ok: false, seq, problem: 'the entry does not follow the one before' };
    if (chainHash(e) !== e.hash) return { ok: false, seq, problem: 'the entry was changed' };
    prev = e.hash;
    expected += 1;
  }
  return { ok: true, head: { seq: expected - 1, hash: prev } };
}

module.exports = { sha256Hex, payloadSha256, genesisHash, chainHash, verifyEntries, iso };
