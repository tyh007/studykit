/**
 * StudyKit v0.4 — `features/research/task-detail/constants`
 *
 * Human-readable label maps shared across the
 * TaskDetail subcomponents. Kept here so the surface
 * (and its tests) reference a single source of truth
 * for status / blocker / completion wording.
 *
 * Pure data; no React, no I/O.
 */

import type { MessageKey } from '../../../shared/i18n';
import type {
  TaskBlockerKind,
  TaskCompletionRefKind,
  TaskStatus,
} from '../../../domain/researchDesign';

export const STATUS_LABELS: Readonly<Record<TaskStatus, MessageKey>> = {
  'open': 'task.status.open',
  'in-progress': 'task.status.in-progress',
  'blocked': 'task.status.blocked',
  'done': 'task.status.done',
  'cancelled': 'task.status.cancelled',
};

export const BLOCKER_LABELS: Readonly<Record<TaskBlockerKind, MessageKey>> = {
  'data': 'task.blocker.data',
  'supervisor': 'task.blocker.supervisor',
  'ethics': 'task.blocker.ethics',
  'access': 'task.blocker.access',
  'analysis': 'task.blocker.analysis',
  'other': 'task.blocker.other',
};

export const COMPLETION_LABELS: Readonly<Record<TaskCompletionRefKind, MessageKey>> = {
  'output': 'task.completion.output',
  'decision': 'task.completion.decision',
  'evidence': 'task.completion.evidence',
};
