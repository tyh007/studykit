/**
 * Error text in the interface language.
 *
 * Errors are thrown in English, deep in the app, and many are internal
 * ("Scratch … not found"). Screens used to show `error.message` as it
 * was, so the Chinese interface showed English sentences. Now:
 *
 * - The English interface shows the message as before (without a
 *   leading "functionName: ").
 * - Other languages show a translation when the message is one a person
 *   can act on (empty field, no network, file too large…); otherwise the
 *   screen's own fallback ("保存失败"), never the English sentence.
 * - `errorDetail` is for "Could not save: {message}": known messages are
 *   translated, others are kept, since the sentence around them is
 *   already in the interface language.
 *
 * The language is the one the I18nProvider last showed, so this works
 * outside components too (callbacks, contexts).
 */

import type { MessageKey } from './messages/en-GB';
import { getTranslator, type MessageVars, type Translate } from './translate';
import { BASE_LOCALE, type Locale } from './types';

let active: Locale = BASE_LOCALE;

/** Called by the I18nProvider with the language on screen. */
export function setActiveLocale(locale: Locale): void {
  active = locale;
}

/** `t` for the language on screen, for code outside components. */
export function activeT(): Translate {
  return getTranslator(active).t;
}

type Known = readonly [RegExp, MessageKey, ((m: RegExpMatchArray) => MessageVars)?];

/** Messages a person can act on. Matched after any "functionName: " prefix is removed. */
const KNOWN: readonly Known[] = [
  [/^Invalid email or password$/i, 'error.badLogin'],
  [/^Email and password are required$/i, 'error.loginNeeded'],
  [/^Invalid email format$/i, 'error.badEmail'],
  [/^Password must be at least (\d+) characters/i, 'error.passwordShort'],
  [/^Password must not exceed/i, 'error.passwordLong'],
  [/^Email already registered$/i, 'error.emailTaken'],
  [/^Too many (authentication attempts|requests)/i, 'error.tooManyTries'],
  [/^(Missing or invalid token|Invalid token|Token expired|User not found)$/i, 'error.signedOut'],
  [/^(Internal server error|Registration failed|Login failed)$|^HTTP 5\d\d/i, 'error.server'],
  [/failed to fetch|networkerror|network (lost|error|request failed)|^offline$|realtime offline|econnrefused|^load failed$|could not reach/i, 'error.network'],
  [/time(d)? ?out/i, 'error.timeout'],
  [/quotaexceeded/i, 'error.storageFull'],
  [/^AI provider error \(401\)|invalid api key|incorrect api key/i, 'error.aiKey'],
  [/^AI provider error \((\d+)\)/, 'error.aiProvider', (m) => ({ status: m[1]! })],
  [/^AI is not configured/, 'error.aiNotSet'],
  [/^Cloud AI is not available in this build/, 'error.cloudAiUnavailable'],
  [/^No local Ollama model is available/, 'error.noOllamaModel'],
  [/^The AI response could not be parsed/, 'error.aiUnreadable'],
  [/^File size exceeds (\d+) ?MB limit|exceeds the (\d+) ?MB limit/i, 'error.fileTooBig', (m) => ({ size: (m[1] ?? m[2])! })],
  [/^Not a valid PDF/i, 'error.pdfOnly'],
  [/^too-large$/, 'error.fileTooLarge'],
  [/only pdf files are allowed|^not-pdf$/i, 'error.pdfOnly'],
  [/^Enter a DOI or URL\.?$/, 'error.enterDoiOrUrl'],
  [/^Enter a complete https:\/\/ URL or DOI/, 'error.badDoiOrUrl'],
  [/cannot be empty|body is empty|needs a title|needs its sentence|must have a non-empty|^\S+ is required\.?$|^empty$/i, 'error.empty'],
  [/^A group needs cards/, 'error.groupNeedsCards'],
  [/^A line needs two different cards/, 'error.lineNeedsTwo'],
  [/^A person named that group/, 'error.groupNamedByPerson'],
  [/^Only plain cards have text to rewrite/, 'error.plainCardsOnly'],
  [/already has a point with that title/, 'error.pointTitleTaken'],
  [/^This disagreement is settled/, 'error.disagreementSettled'],
  [/^Conflict is already resolved/, 'error.conflictResolved'],
  [/^Shared collaboration is unavailable in this workspace/, 'error.noCollaboration'],
  [/^Select at least one verified Evidence/, 'error.pickVerifiedExcerpt'],
  [/only available in a local workspace/, 'error.localOnly'],
  [/^This source has no file attached/, 'error.sourceNoFile'],
  [/^Sources cannot be read here/, 'error.sourcesUnreadable'],
  [/^No browser-era data was found/, 'error.noLegacyData'],
  [/does not support legacy migration/, 'error.noLegacyImport'],
  [/not found|no longer exists|is gone\.?$|^That \w+ is not in the project|^not-found$|^work-gone$|is not on this board/i, 'error.gone'],
];

function rawMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return raw.replace(/^[A-Za-z_]\w*: /, '').trim();
}

function knownText(raw: string): string | null {
  for (const [pattern, key, vars] of KNOWN) {
    const m = raw.match(pattern);
    if (m) return activeT()(key, vars?.(m));
  }
  return null;
}

/**
 * What to show for an error on its own. `fallback` is the screen's own
 * text for "that did not work" (already translated).
 */
export function errorText(error: unknown, fallback?: string): string {
  const raw = rawMessage(error);
  if (active === BASE_LOCALE) return raw || fallback || activeT()('error.generic');
  return (raw && knownText(raw)) || fallback || activeT()('error.generic');
}

/**
 * An optional reason in the interface language, or null when there is
 * none worth showing: in English the message itself; elsewhere only a
 * known translation (an unknown English sentence is left out).
 */
export function errorKnown(error: unknown): string | null {
  const raw = rawMessage(error);
  if (!raw) return null;
  if (active === BASE_LOCALE) return raw;
  return knownText(raw) ?? null;
}

/** The reason, to put inside a sentence that already says what failed. */
export function errorDetail(error: unknown): string {
  const raw = rawMessage(error) || (error == null ? '' : String(error));
  if (active === BASE_LOCALE) return raw;
  return knownText(raw) ?? raw;
}
