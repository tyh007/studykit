// Looking up strings and formatting values for one interface language.
// Pure functions: no React, no storage, so they are easy to test and
// can be used outside components.

import { BASE_LOCALE, type Locale } from './types';
import { enGB, type MessageKey, type MessageValue } from './messages/en-GB';

export type MessageTable = Partial<Record<MessageKey, MessageValue>>;

// ---------------------------------------------------------------------------
// Tables: British English ships with the first screen (it is the base and
// the fallback for every language); every other language is its own
// chunk, loaded when it is first needed. Adding a language means adding
// its loader here — the type makes that impossible to forget.
// ---------------------------------------------------------------------------

const LOADERS: Record<Locale, () => Promise<MessageTable>> = {
  'en-GB': async () => enGB,
  'zh-CN': () => import('./messages/zh-CN').then((m) => m.zhCN),
};

const loaders: Partial<Record<Locale, () => Promise<MessageTable>>> = { ...LOADERS };
const tables = new Map<Locale, MessageTable>([[BASE_LOCALE, enGB]]);
const pending = new Map<Locale, Promise<void>>();

/** True once `locale`'s strings are in memory and can be shown. */
export function isLocaleLoaded(locale: Locale): boolean {
  return tables.has(locale);
}

/**
 * Load `locale`'s strings. Safe to call repeatedly: one load at a time
 * per language, and a failed load (e.g. a chunk that could not be
 * fetched) can be tried again later.
 */
export function loadLocale(locale: Locale): Promise<void> {
  if (tables.has(locale)) return Promise.resolve();
  let load = pending.get(locale);
  if (!load) {
    const loader = loaders[locale] ?? LOADERS[locale];
    load = loader()
      .then((table) => {
        tables.set(locale, table);
        cache.delete(locale);
      })
      .finally(() => pending.delete(locale));
    pending.set(locale, load);
  }
  return load;
}

/** @internal Tests: replace how a language loads, and forget it if loaded. */
export function __setLocaleLoaderForTests(locale: Locale, loader: (() => Promise<MessageTable>) | null): void {
  if (locale === BASE_LOCALE) throw new Error('The base language is always loaded');
  if (loader) loaders[locale] = loader;
  else loaders[locale] = LOADERS[locale];
  tables.delete(locale);
  pending.delete(locale);
  cache.delete(locale);
}

export type MessageVars = Readonly<Record<string, string | number>>;
export type Translate = (key: MessageKey, vars?: MessageVars) => string;

export interface Formatters {
  /** A calendar date, e.g. "2 Dec 2026" / "2026年12月2日". */
  date(value: Date | string | number): string;
  /** Date and time, e.g. "2 Dec 2026, 16:30". */
  dateTime(value: Date | string | number): string;
  number(value: number): string;
  /** "3 minutes ago" / "3分钟前", measured from `now`. */
  relative(value: Date | string | number, now?: Date | number): string;
}

export interface Translator {
  readonly locale: Locale;
  readonly t: Translate;
  readonly format: Formatters;
}

const PLACEHOLDER = /\{(\w+)\}/g;

function pick(value: MessageValue, locale: Locale, vars: MessageVars | undefined): string {
  if (typeof value === 'string') return value;
  const count = typeof vars?.count === 'number' ? vars.count : Number(vars?.count ?? NaN);
  if (count === 0 && value.zero !== undefined) return value.zero;
  if (Number.isFinite(count)) {
    const form = new Intl.PluralRules(locale).select(count);
    const chosen = value[form as keyof typeof value];
    if (chosen !== undefined) return chosen;
  }
  return value.other;
}

function toDate(value: Date | string | number): Date {
  return value instanceof Date ? value : new Date(value);
}

const RELATIVE_STEPS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 7],
  ['week', 4.345],
  ['month', 12],
  ['year', Infinity],
];

/**
 * A translator for `locale`. Its strings must be loaded (`loadLocale`);
 * until then every string shows in British English.
 */
export function createTranslator(locale: Locale): Translator {
  const own = tables.get(locale) ?? {};
  const numberFormat = new Intl.NumberFormat(locale);
  const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const dateTimeFormat = new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const relativeFormat = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

  const t: Translate = (key, vars) => {
    const value = own[key] ?? enGB[key];
    // A key missing everywhere is a programming error the type system
    // already prevents; show the key rather than nothing.
    if (value === undefined) return key;
    const text = pick(value, locale, vars);
    if (!vars) return text;
    return text.replace(PLACEHOLDER, (whole, name: string) => {
      const v = vars[name];
      if (v === undefined) return whole;
      return typeof v === 'number' ? numberFormat.format(v) : v;
    });
  };

  const format: Formatters = {
    date: (value) => dateFormat.format(toDate(value)),
    dateTime: (value) => dateTimeFormat.format(toDate(value)),
    number: (value) => numberFormat.format(value),
    relative(value, now = Date.now()) {
      let delta = (toDate(value).getTime() - toDate(now).getTime()) / 1000;
      for (const [unit, size] of RELATIVE_STEPS) {
        if (Math.abs(delta) < size) return relativeFormat.format(Math.round(delta), unit);
        delta /= size;
      }
      return relativeFormat.format(Math.round(delta), 'year');
    },
  };

  return { locale, t, format };
}

const cache = new Map<Locale, Translator>();
/**
 * One translator per language, made on first use. A language whose
 * strings are not loaded yet gets a translator that is not kept, so the
 * real one replaces it once they arrive.
 */
export function getTranslator(locale: Locale = BASE_LOCALE): Translator {
  let translator = cache.get(locale);
  if (!translator) {
    translator = createTranslator(locale);
    if (tables.has(locale)) cache.set(locale, translator);
  }
  return translator;
}
