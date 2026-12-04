/**
 * v0.6 W3: in-process events from the HTTP routes to the WebSocket hub.
 *
 *   head        { projectId, head: { seq, hash } }  after ops were committed
 *   membership  { projectId, userId, role | null }  a role changed or a member left
 *
 * One server instance is assumed (ADR-005 §8). Several instances would
 * need a shared pub/sub here; nothing else changes.
 */

const { EventEmitter } = require('events');

const collabEvents = new EventEmitter();
collabEvents.setMaxListeners(50);

module.exports = { collabEvents };
