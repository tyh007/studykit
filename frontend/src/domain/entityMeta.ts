/**
 * StudyKit v0.6 — `domain/entityMeta` (ADR-005 §2–§3)
 *
 * The envelope every entity that may sync carries: which container it
 * belongs to, who created and last changed it, and whether it is
 * shared with the container's members or private to its author.
 *
 * Containers: board, conversation, memory and skills hang off an
 * `EntityContainer`, never a bare project id. That is a navigation
 * container (`ContainerRef`: a research project or a study course) or
 * the user's own `personal` container, which holds things that follow
 * the user across their devices and are never shown to anyone else.
 *
 * ADR-005 §2 says `ContainerKind` gains `personal`. It is kept out of
 * `ContainerKind` here on purpose: `ContainerRef` drives navigation and
 * always has a mode (Study / Research), while a personal container has
 * none. A separate type keeps every existing route and mode switch
 * unchanged.
 */

import { isContainerRef, type ContainerRef } from './workspace';

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------

export interface PersonalContainerRef {
  readonly workspaceId: string | null;
  readonly kind: 'personal';
  /** One per user; created on first launch (ADR-005, resolved question 1). */
  readonly id: string;
}

export type EntityContainer = ContainerRef | PersonalContainerRef;

export function personalContainer(workspaceId: string | null, id: string): PersonalContainerRef {
  return { workspaceId, kind: 'personal', id };
}

export function isPersonalContainer(container: EntityContainer): container is PersonalContainerRef {
  return container.kind === 'personal';
}

export function isEntityContainer(value: unknown): value is EntityContainer {
  if (isContainerRef(value)) return true;
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.kind === 'personal' &&
    (v.workspaceId === null || typeof v.workspaceId === 'string') &&
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    !('mode' in v)
  );
}

/** A stable string for indexing and comparing containers. */
export function containerKey(container: EntityContainer): string {
  return `${container.workspaceId ?? 'local'}/${container.kind}/${container.id}`;
}

export function sameContainer(a: EntityContainer, b: EntityContainer): boolean {
  return containerKey(a) === containerKey(b);
}

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

/**
 * Who performed a write. Informational on the client; the server records
 * the authenticated caller itself and never trusts this for authority
 * (ADR-005 §3, §7).
 */
export type Actor =
  | { readonly kind: 'user'; readonly userId: string }
  /** `userId` is the person who asked the AI. */
  | { readonly kind: 'ai'; readonly userId: string; readonly provider: string; readonly model: string }
  | { readonly kind: 'agent'; readonly userId: string; readonly agentName: string }
  | { readonly kind: 'import'; readonly userId: string; readonly source: string };

export function userActor(userId: string): Actor {
  return { kind: 'user', userId };
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function isActor(value: unknown): value is Actor {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (!nonEmpty(v.userId)) return false;
  switch (v.kind) {
    case 'user':
      return true;
    case 'ai':
      return nonEmpty(v.provider) && nonEmpty(v.model);
    case 'agent':
      return nonEmpty(v.agentName);
    case 'import':
      return nonEmpty(v.source);
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------

export type Visibility = 'shared' | 'private';

export interface EntityMeta {
  /** Client-generated, globally unique. */
  readonly id: string;
  readonly container: EntityContainer;
  readonly createdBy: Actor;
  readonly updatedBy: Actor;
  /** Client clock; informational only. Order comes from the server. */
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly visibility: Visibility;
  /** Server sequence of the last accepted write; set on pull (W3). */
  readonly rev?: number;
}

/** Fields a later write may not change. */
export const IMMUTABLE_META_FIELDS = ['id', 'container', 'createdBy', 'createdAt'] as const;

export interface NewMetaInput {
  readonly id: string;
  readonly container: EntityContainer;
  readonly actor: Actor;
  readonly now: string;
  /** Defaults to `shared`, or `private` in a personal container. */
  readonly visibility?: Visibility;
}

export function newEntityMeta(input: NewMetaInput): EntityMeta {
  return {
    id: input.id,
    container: input.container,
    createdBy: input.actor,
    updatedBy: input.actor,
    createdAt: input.now,
    updatedAt: input.now,
    visibility: isPersonalContainer(input.container) ? 'private' : input.visibility ?? 'shared',
  };
}

/** The envelope after `actor` changes the entity at `now`. */
export function touchMeta<T extends EntityMeta>(entity: T, actor: Actor, now: string): T {
  return { ...entity, updatedBy: actor, updatedAt: now };
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** Problems with an envelope, as readable sentences; empty when valid. */
export function checkEntityMeta(value: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (!nonEmpty(value.id) || value.id.length > 200) problems.push('id must be a non-empty string');
  if (!isEntityContainer(value.container)) problems.push('container is not a valid container');
  if (!isActor(value.createdBy)) problems.push('createdBy is not a valid actor');
  if (!isActor(value.updatedBy)) problems.push('updatedBy is not a valid actor');
  if (!isIsoDate(value.createdAt)) problems.push('createdAt is not a date');
  if (!isIsoDate(value.updatedAt)) problems.push('updatedAt is not a date');
  if (value.visibility !== 'shared' && value.visibility !== 'private') problems.push('visibility must be shared or private');
  if (
    isEntityContainer(value.container) &&
    isPersonalContainer(value.container) &&
    value.visibility !== 'private'
  ) {
    problems.push('everything in a personal container is private');
  }
  if (value.rev !== undefined && (!Number.isInteger(value.rev) || (value.rev as number) < 0)) {
    problems.push('rev must be a non-negative integer');
  }
  return problems;
}
