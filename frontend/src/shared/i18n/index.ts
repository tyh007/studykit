// Public entry point for interface languages (v0.6 plan §3.5).
//
// New interface code takes every visible string from `t('key')` and
// adds the key to `messages/en-GB.ts` (and a translation to
// `messages/zh-CN.ts`). The i18n tests check that the tables agree and
// that migrated files carry no hard-coded text or emoji.

export {
  SUPPORTED_LOCALES,
  BASE_LOCALE,
  LANGUAGE_STORAGE_KEY,
  LANGUAGE_CHANGED_AT_KEY,
  LOCALE_ENDONYMS,
  LOCALE_SHORT_ENDONYMS,
  isLocale,
  parseLanguagePreference,
  localeFromSystem,
  resolveLocale,
  type Locale,
  type LanguagePreference,
} from './types';
export type { MessageKey } from './messages/en-GB';
export {
  createTranslator,
  getTranslator,
  isLocaleLoaded,
  loadLocale,
  type Translate,
  type Translator,
  type Formatters,
  type MessageVars,
  type MessageTable,
} from './translate';
export {
  createLocalStorageLanguageStorage,
  createInMemoryLanguageStorage,
  createNavigatorLanguageSource,
  createFakeSystemLanguageSource,
  type LanguageStorage,
  type SystemLanguageSource,
} from './adapters';
export { errorText, errorDetail, errorKnown, activeT } from './errorText';
export {
  I18nProvider,
  useI18n,
  useT,
  WordingProvider,
  type Wording,
  type I18nAdapters,
  type I18nContextValue,
  type I18nProviderProps,
} from './I18nProvider';
