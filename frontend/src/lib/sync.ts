import { useStore } from '../store/useStore';
import { syncApi, getAuthToken } from './api';
import { db } from './db';
import type { SyncOperation } from '../types';

let pushTimer: ReturnType<typeof setInterval> | null = null;
let deviceRegistered = false;
let currentWorkspaceId: string | null = null;

// The pull cursor is the server's `s:<server_seq>`, one per
// workspace. It only ever comes from a pull response: the
// device's own sequence numbers say nothing about what other
// devices have pushed.
const CURSOR_PREFIX = 'studykit_sync_cursor:';
const MAX_PULL_PAGES = 50;

function getPullCursor(workspaceId: string): string {
  return localStorage.getItem(CURSOR_PREFIX + workspaceId) || '0';
}

function setPullCursor(workspaceId: string, cursor: string): void {
  localStorage.setItem(CURSOR_PREFIX + workspaceId, cursor);
}

/**
 * Set the sync status indicator.
 * Used by NoteEditor and other components to show save state.
 */
export function setSyncStatus(status: 'synced' | 'pending' | 'error' | 'offline') {
  useStore.getState().setSyncStatus(status);
}

/**
 * Register this device with the backend.
 * If the device ID is already taken by another user, the server returns a new one.
 */
async function registerDevice(): Promise<boolean> {
  try {
    const store = useStore.getState();
    let deviceId = store.deviceId;
    const result = await syncApi.registerDevice(deviceId, navigator.userAgent?.substring(0, 100) || 'StudyKit Web');
    // If server reassigned our device ID (cross-user conflict), update local storage
    if (result.device_id && result.device_id !== deviceId) {
      localStorage.setItem('studykit_device_id', result.device_id);
      // Update the store's deviceId by re-reading from localStorage
      const newId = localStorage.getItem('studykit_device_id') || crypto.randomUUID();
      // Force refresh: update store's internal deviceId
      useStore.setState({ deviceId: newId });
    }
    deviceRegistered = true;
    return true;
  } catch (err) {
    console.warn('Device registration failed (may be offline):', (err as Error)?.message);
    return false;
  }
}

type PushStatus = 'applied' | 'duplicate' | 'conflict' | 'rejected' | 'failed';

/** Ops still to send: not yet accepted, and not set aside. */
function isPending(op: SyncOperation): boolean {
  return !op.applied_at && !op.sync_state;
}

/**
 * Ops the server would not take as sent (a version conflict
 * or a malformed op). They stay on this device, never
 * re-sent automatically, until someone resolves them.
 */
export async function listUnsyncedOperations(workspaceId: string): Promise<SyncOperation[]> {
  return db.syncOperations
    .where('workspace_id')
    .equals(workspaceId)
    .filter((op) => !op.applied_at && !!op.sync_state)
    .toArray();
}

function describeConflict(c: { server_version?: number; client_version?: number } | undefined): string {
  if (!c || c.server_version === undefined) return 'conflict';
  return `server has version ${c.server_version}; this change was made on version ${c.client_version ?? '?'}`;
}

/**
 * Push pending sync operations to the server.
 *
 * Only ops the server reports as stored are marked
 * `applied_at`. A conflict or rejection is kept with the
 * reason (`sync_state`, `sync_error`); a server error or an
 * op the server never answered for stays pending and is
 * sent again next round.
 */
async function pushOperations(): Promise<void> {
  const store = useStore.getState();
  const workspaceId = store.workspace_id;
  const deviceId = store.deviceId;
  const token = getAuthToken();

  if (!workspaceId || !token || !deviceRegistered) return;

  try {
    // Get pending operations from Dexie
    const pendingOps = await db.syncOperations
      .where('workspace_id')
      .equals(workspaceId)
      .filter(isPending)
      .toArray();

    if (pendingOps.length === 0) {
      if ((await listUnsyncedOperations(workspaceId)).length > 0) store.setSyncStatus('error');
      return;
    }

    const result = await syncApi.push({
      workspace_id: workspaceId,
      device_id: deviceId,
      operations: pendingOps.map((op: any) => ({
        id: op.id,
        sequence_number: op.sequence_number,
        target_table: op.target_table,
        target_id: op.target_id,
        operation_type: op.operation_type,
        patch_json: op.patch_json,
        base_version: op.base_version,
      })),
    });

    const sent = new Set(pendingOps.map((op) => op.id));
    const status = new Map<string, PushStatus>();
    for (const r of result.results ?? []) {
      if (r && sent.has(r.operation_id)) status.set(r.operation_id, r.status);
    }
    const conflictById = new Map((result.conflicts ?? []).map((c: any) => [c.operation_id, c]));
    const rejectedById = new Map((result.rejected ?? []).map((r: any) => [r.operation_id, r]));

    const now = new Date().toISOString();
    let retry = 0;
    for (const op of pendingOps) {
      switch (status.get(op.id)) {
        case 'applied':
        case 'duplicate':
          await db.syncOperations.update(op.id, { applied_at: now, sync_state: undefined, sync_error: undefined });
          break;
        case 'conflict':
          await db.syncOperations.update(op.id, { sync_state: 'conflict', sync_error: describeConflict(conflictById.get(op.id)) });
          break;
        case 'rejected':
          await db.syncOperations.update(op.id, { sync_state: 'rejected', sync_error: rejectedById.get(op.id)?.error ?? 'rejected' });
          break;
        default:
          // 'failed' or no answer: leave it pending.
          retry += 1;
      }
    }

    // No cursor update here: the pull cursor only moves when
    // this device has actually received the ops before it.

    const kept = await listUnsyncedOperations(workspaceId);
    if (kept.length > 0) {
      console.warn('Sync: changes the server did not accept are kept on this device:', kept.map((op) => op.id));
      store.setSyncStatus('error');
    } else {
      store.setSyncStatus(retry > 0 ? 'pending' : 'synced');
    }
  } catch (err) {
    console.warn('Sync push failed:', (err as Error)?.message);
    store.setSyncStatus('offline');
  }
}

/**
 * Pull remote operations from the server.
 */
async function pullOperations(): Promise<void> {
  const store = useStore.getState();
  const workspaceId = store.workspace_id;
  const token = getAuthToken();

  if (!workspaceId || !token || !deviceRegistered) return;

  try {
    for (let page = 0; page < MAX_PULL_PAGES; page += 1) {
      const result = await syncApi.pull(workspaceId, getPullCursor(workspaceId));
      await applyPulledPage(result.operations);
      // Saved only after the page is applied, so a failure
      // part-way re-pulls the page instead of skipping it.
      if (result.server_cursor) setPullCursor(workspaceId, result.server_cursor);
      if (!result.has_more) break;
    }
  } catch (err) {
    // Silent fail for pull — it's not critical
    console.debug('Sync pull skipped (offline or not ready)');
  }
}

async function applyPulledPage(operations: any[]): Promise<void> {
  // Apply remote operations to local Dexie
  for (const op of operations) {
    await applyRemoteOperation(op);
  }

  // Record pulled operations locally to avoid re-pulling
  for (const op of operations) {
    const exists = await db.syncOperations.get(op.id);
    if (!exists) {
      await db.syncOperations.add({
        id: op.id,
        workspace_id: op.workspace_id,
        device_id: op.device_id,
        sequence_number: op.sequence_number,
        target_table: op.target_table,
        target_id: op.target_id,
        operation_type: op.operation_type,
        patch_json: op.patch_json,
        base_version: op.base_version,
        created_at: op.created_at,
        applied_at: op.applied_at,
      } as any);
    }
  }
}

/**
 * Apply a single remote operation to local Dexie.
 */
async function applyRemoteOperation(op: any): Promise<void> {
  try {
    const { target_table, target_id, operation_type, patch_json } = op;

    switch (target_table) {
      case 'modules':
        if (operation_type === 'delete') {
          await db.modules.update(target_id, { deleted_at: new Date().toISOString() } as any);
        }
        break;
      case 'lectures':
        if (operation_type === 'delete') {
          await db.lectures.update(target_id, { deleted_at: new Date().toISOString() } as any);
        }
        break;
      case 'note_blocks':
        if (operation_type === 'delete') {
          await db.noteBlocks.update(target_id, { deleted_at: new Date().toISOString() } as any);
        }
        break;
      // More target tables can be added as sync expands
    }
  } catch (err) {
    console.warn('Failed to apply remote operation:', err);
  }
}

/**
 * Record a local operation for later sync.
 */
export async function recordOperation(
  targetTable: string,
  targetId: string,
  operationType: string,
  patchJson: any,
  baseVersion?: number,
): Promise<void> {
  const store = useStore.getState();
  const workspaceId = store.workspace_id;
  const deviceId = store.deviceId;

  if (!workspaceId) return;

  // Get next sequence number for this device
  const existingOps = await db.syncOperations
    .where('device_id')
    .equals(deviceId)
    .reverse()
    .sortBy('sequence_number');

  const lastSeq = existingOps.length > 0 ? existingOps[0].sequence_number : 0;

  await db.syncOperations.add({
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    device_id: deviceId,
    sequence_number: lastSeq + 1,
    target_table: targetTable,
    target_id: targetId,
    operation_type: operationType,
    patch_json: patchJson,
    base_version: baseVersion,
    created_at: new Date().toISOString(),
  } as any);
}

/**
 * Initialize sync detection and periodic sync.
 * Registers the device and starts push/pull cycles.
 */
export async function initSyncDetection() {
  const store = useStore.getState();

  // Set initial status
  store.setSyncStatus('synced');

  // Listen for auth change: register device when token is available
  const token = getAuthToken();
  if (token && store.workspace_id) {
    currentWorkspaceId = store.workspace_id;
    deviceRegistered = await registerDevice();
  }

  // Re-register device if workspace_id changes (user switch)
  useStore.subscribe((state) => {
    if (state.workspace_id && state.workspace_id !== currentWorkspaceId) {
      currentWorkspaceId = state.workspace_id;
      deviceRegistered = false;
      registerDevice().then((ok) => {
        deviceRegistered = ok;
        if (ok) {
          pushOperations().catch(() => {});
          pullOperations().catch(() => {});
        }
      });
    }
  });

  // Listen for online/offline events
  window.addEventListener('online', async () => {
    store.setSyncStatus('synced');
    if (!deviceRegistered) {
      deviceRegistered = await registerDevice();
    }
    if (deviceRegistered) {
      await pushOperations();
      await pullOperations();
    }
  });

  window.addEventListener('offline', () => {
    store.setSyncStatus('offline');
  });

  // Listen for custom events from NoteEditor
  window.addEventListener('studykit:notes:saved', async () => {
    if (deviceRegistered) {
      // Don't block — fire and forget
      pushOperations().catch(() => {});
    }
  });

  // Periodic sync every 30 seconds if device is registered
  if (pushTimer) clearInterval(pushTimer);
  pushTimer = setInterval(async () => {
    if (!deviceRegistered || !getAuthToken() || !store.workspace_id) return;
    await pushOperations();
    await pullOperations();
  }, 30000);

  // Retry registration every 10 seconds until successful
  const regRetry = setInterval(async () => {
    if (deviceRegistered || !getAuthToken()) {
      clearInterval(regRetry);
      return;
    }
    deviceRegistered = await registerDevice();
  }, 10000);
}

// Expose a way to trigger manual sync (called on login)
export async function triggerSync(workspaceId: string): Promise<void> {
  const store = useStore.getState();
  store.setSyncStatus('pending');

  if (!deviceRegistered) {
    deviceRegistered = await registerDevice();
  }

  if (deviceRegistered) {
    await pushOperations();
    await pullOperations();
  }

  // Keep what the push found (error / offline / still sending).
  if (useStore.getState().syncStatus === 'pending' && deviceRegistered) {
    const stillPending = await db.syncOperations
      .where('workspace_id')
      .equals(workspaceId)
      .filter(isPending)
      .count();
    if (stillPending === 0) store.setSyncStatus('synced');
  }
}
