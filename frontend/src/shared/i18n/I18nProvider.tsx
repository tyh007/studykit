// React side of the interface language: holds the preference, follows
// the system when asked to, and gives components `t` and formatters.
// Switching language re-renders in place; no reload, and user content
// is untouched.
//
// Components outside a provider (most unit tests) get British English,
// so they render exactly as before.
//
// Languages other than British English load on demand (`loadLocale`).
// The composition root loads the starting language before the first
// render; after a switch, the current language stays on screen until
// the new one has loaded, then everything changes at once.

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { BASE_LOCALE, resolveLocale, type LanguagePreference, type Locale } from './types';
import { getTranslator, isLocaleLoaded, loadLocale, type Formatters, type Translate } from './translate';
import { setActiveLocale } from './errorText';
import type { LanguageStorage, SystemLanguageSource } from './adapters';
import { enGB, type MessageKey } from './messages/en-GB';

export interface I18nAdapters {
  storage: LanguageStorage;
  systemLanguage: SystemLanguageSource;
  /** Element whose `lang` attribute follows the language. Defaults to <html>. */
  documentTarget?: HTMLElement | null;
}

export interface I18nContextValue {
  /** What the user chose. */
  readonly preference: LanguagePreference;
  /** The language actually shown. */
  readonly locale: Locale;
  /** The chosen language while its strings are still loading; null otherwise. */
  readonly loadingLocale: Locale | null;
  /** The language "system" currently means. */
  readonly systemLocale: Locale;
  /** When the preference was chosen (ISO, UTC); null if never chosen on this device. */
  readonly preferenceChangedAt: string | null;
  /**
   * Choose a language. `changedAt` is given only when the choice comes
   * from elsewhere (the account) and keeps that time; otherwise it is now.
   */
  setPreference(preference: LanguagePreference, changedAt?: string): void;
  readonly t: Translate;
  readonly format: Formatters;
}

const base = getTranslator();
const I18nContext = createContext<I18nContextValue>({
  preference: 'system',
  locale: base.locale,
  loadingLocale: null,
  systemLocale: base.locale,
  preferenceChangedAt: null,
  setPreference: () => {},
  t: base.t,
  format: base.format,
});

export interface I18nProviderProps {
  adapters: I18nAdapters;
  children: React.ReactNode;
}

export function I18nProvider({ adapters, children }: I18nProviderProps): React.ReactElement {
  const { storage, systemLanguage, documentTarget } = adapters;
  // Read synchronously so the first render is already in the right language.
  const [preference, setPreferenceState] = useState<LanguagePreference>(() => storage.read());
  const [preferenceChangedAt, setChangedAt] = useState<string | null>(() => storage.readChangedAt?.() ?? null);
  const [system, setSystem] = useState<readonly string[]>(() => systemLanguage.current());

  useEffect(() => systemLanguage.subscribe(setSystem), [systemLanguage]);

  const systemLocale = resolveLocale('system', system);
  const wanted = preference === 'system' ? systemLocale : preference;
  // What is on screen: the wanted language once loaded, else what was shown before.
  const [shown, setShown] = useState<Locale>(() => (isLocaleLoaded(wanted) ? wanted : BASE_LOCALE));
  const locale = isLocaleLoaded(wanted) ? wanted : shown;

  useEffect(() => {
    if (isLocaleLoaded(wanted)) {
      setShown(wanted);
      return;
    }
    let live = true;
    loadLocale(wanted).then(
      () => {
        if (live) setShown(wanted);
      },
      () => {
        // Could not load (e.g. offline before the chunk was cached): stay
        // in the current language; the next switch or start tries again.
      },
    );
    return () => {
      live = false;
    };
  }, [wanted]);

  useEffect(() => {
    const target = documentTarget ?? (typeof document !== 'undefined' ? document.documentElement : null);
    if (target && target.getAttribute('lang') !== locale) target.setAttribute('lang', locale);
  }, [locale, documentTarget]);

  const setPreference = useCallback(
    (next: LanguagePreference, changedAt?: string) => {
      const at = changedAt ?? new Date().toISOString();
      setPreferenceState(next);
      setChangedAt(at);
      storage.write(next, at);
    },
    [storage],
  );

  const value = useMemo<I18nContextValue>(() => {
    const { t, format } = getTranslator(locale);
    setActiveLocale(locale);
    const loadingLocale = wanted === locale ? null : wanted;
    return { preference, locale, loadingLocale, systemLocale, preferenceChangedAt, setPreference, t, format };
  }, [preference, locale, wanted, systemLocale, preferenceChangedAt, setPreference]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

/** Just the string lookup, for components that need nothing else. */
export function useT(): Translate {
  return useContext(I18nContext).t;
}

/** Wordings a part of the app can switch to (v0.6 S1: a course says "slides", not "sources"). */
export type Wording = 'course';

/**
 * Inside this, a key with a variant for `wording` (`'<key>@course'` in
 * the tables) shows that variant; every other key is unchanged. So the
 * board, its drawer and the conversation speak of a course's slides and
 * concepts without each knowing they are in a course.
 */
export function WordingProvider({ wording, children }: { readonly wording: Wording | null; readonly children: React.ReactNode }): React.ReactElement {
  const parent = useContext(I18nContext);
  const value = useMemo<I18nContextValue>(() => {
    if (!wording) return parent;
    const t: Translate = (key, vars) => {
      const variant = `${key}@${wording}`;
      return variant in enGB ? parent.t(variant as MessageKey, vars) : parent.t(key, vars);
    };
    return { ...parent, t };
  }, [parent, wording]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
