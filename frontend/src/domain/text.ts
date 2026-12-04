/**
 * StudyKit v0.6 — `domain/text` (ADR-005 §10, the text-field seam)
 *
 * Every long-lived piece of text a person writes (card text, decision
 * statements, messages, memory, skill instructions) is a `TextValue`,
 * and is read and written only through this module. Today a
 * `TextValue` is plain text. If shared documents later move to a
 * CRDT (plan decision 4, option C), this module and the `locked-text`
 * sync policy change; call sites do not.
 *
 * `TextValue` is opaque on purpose: outside this file the type has no
 * `.text` field, so reading the string any other way fails the type
 * check. (This replaces the lint rule ADR-005 §10 mentions; the
 * project has no linter, and a type error cannot be switched off by
 * accident.) At run time it is a plain object, `{ kind: 'plain', text }`,
 * so it stores and syncs as ordinary JSON.
 */

import type { Actor } from './entityMeta';

declare const textValueBrand: unique symbol;

/** Text a person wrote. Read with `readText`, change with `writeText`. */
export interface TextValue {
  readonly kind: 'plain';
  readonly [textValueBrand]: true;
}

/** The run-time shape. Never exported. */
interface PlainTextRecord {
  readonly kind: 'plain';
  readonly text: string;
}

/** Upper bound for one text value (characters). Keeps a single card or
 *  message well under the 256 KiB sync payload limit (ADR-005 §6). */
export const MAX_TEXT_LENGTH = 100_000;

export function plainText(text: string): TextValue {
  return { kind: 'plain', text } satisfies PlainTextRecord as unknown as TextValue;
}

export const EMPTY_TEXT: TextValue = plainText('');

export function readText(value: TextValue): string {
  return (value as unknown as PlainTextRecord).text;
}

/**
 * The next version of `prev` after someone typed `next`. `actor` is
 * unused for plain text; a CRDT representation records it per edit,
 * which is why every write already supplies it.
 */
export function writeText(prev: TextValue | null, next: string, actor: Actor): TextValue {
  void prev;
  void actor;
  return plainText(next);
}

export function textEquals(a: TextValue, b: TextValue): boolean {
  return readText(a) === readText(b);
}

export function isEmptyText(value: TextValue): boolean {
  return readText(value).trim().length === 0;
}

/** Trust-boundary check for stored or synced values. */
export function isTextValue(value: unknown): value is TextValue {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.kind === 'plain' && typeof v.text === 'string' && v.text.length <= MAX_TEXT_LENGTH;
}
