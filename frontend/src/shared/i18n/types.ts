// Interface languages. Decided in the v0.6 plan §3.5:
//   - default follows the system: a system that prefers Chinese gets
//     Chinese, every other system gets British English (en-GB);
//   - en-GB is the base table; any string a language lacks falls back
//     to it; adding a language means adding one table here;
//   - only the interface is translated, never user content.

export const SUPPORTED_LOCALES = ['en-GB', 'zh-CN'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const BASE_LOCALE: Locale = 'en-GB';

export type LanguagePreference = 'system' | Locale;

export const LANGUAGE_STORAGE_KEY = 'studykit.language';
/** When the language was last chosen, so the account and the device can tell which choice is newer. */
export const LANGUAGE_CHANGED_AT_KEY = 'studykit.language.changedAt';

/**
 * Each language's own name for itself. Shown as is in every interface
 * language, so people can find theirs even when they cannot read the
 * current one.
 */
export const LOCALE_ENDONYMS: Record<Locale, string> = {
  'en-GB': 'English (UK)',
  'zh-CN': '中文（简体）',
};

/** Short own-language names, for tight spots like "System (English)". */
export const LOCALE_SHORT_ENDONYMS: Record<Locale, string> = {
  'en-GB': 'English',
  'zh-CN': '中文',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function parseLanguagePreference(value: unknown): LanguagePreference {
  return value === 'system' || isLocale(value) ? value : 'system';
}

/**
 * The interface language for the system's preferred languages. Only
 * the first preference counts: someone whose system lists English
 * first and Chinese second has chosen English.
 */
export function localeFromSystem(systemLanguages: readonly string[]): Locale {
  const first = (systemLanguages[0] ?? '').toLowerCase();
  // Only Simplified Chinese ships so far, so every Chinese system gets it.
  if (first === 'zh' || first.startsWith('zh-')) return 'zh-CN';
  return BASE_LOCALE;
}

export function resolveLocale(preference: LanguagePreference, systemLanguages: readonly string[]): Locale {
  return preference === 'system' ? localeFromSystem(systemLanguages) : preference;
}
