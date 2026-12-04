// Where the language preference is kept and where the system's
// languages come from. Same shape as the theme adapters: the real
// ones are defensive (storage and navigator can throw in sandboxes),
// and tests pass in-memory fakes.

import { LANGUAGE_STORAGE_KEY, parseLanguagePreference, type LanguagePreference } from './types';

export interface LanguageStorage {
  read(): LanguagePreference;
  write(preference: LanguagePreference): void;
}

export interface SystemLanguageSource {
  /** The system's preferred languages, most preferred first. */
  current(): readonly string[];
  /** Called when the system language changes. Returns an unsubscribe. */
  subscribe(listener: (languages: readonly string[]) => void): () => void;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function createLocalStorageLanguageStorage(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined = defaultStorage(),
): LanguageStorage {
  return {
    read() {
      try {
        return parseLanguagePreference(storage?.getItem(LANGUAGE_STORAGE_KEY));
      } catch {
        return 'system';
      }
    },
    write(preference) {
      try {
        storage?.setItem(LANGUAGE_STORAGE_KEY, preference);
      } catch {
        // Private mode or a full quota: the choice still holds for this session.
      }
    },
  };
}

export function createInMemoryLanguageStorage(initial: LanguagePreference = 'system'): LanguageStorage {
  let current = initial;
  return {
    read: () => current,
    write: (preference) => {
      current = preference;
    },
  };
}

function readNavigatorLanguages(): readonly string[] {
  try {
    if (typeof navigator === 'undefined') return [];
    if (navigator.languages && navigator.languages.length > 0) return navigator.languages;
    return navigator.language ? [navigator.language] : [];
  } catch {
    return [];
  }
}

export function createNavigatorLanguageSource(): SystemLanguageSource {
  return {
    current: readNavigatorLanguages,
    subscribe(listener) {
      if (typeof window === 'undefined') return () => {};
      const handler = (): void => listener(readNavigatorLanguages());
      try {
        window.addEventListener('languagechange', handler);
      } catch {
        return () => {};
      }
      return () => window.removeEventListener('languagechange', handler);
    },
  };
}

export function createFakeSystemLanguageSource(initial: readonly string[] = ['en-GB']): SystemLanguageSource & {
  set(languages: readonly string[]): void;
} {
  let current = initial;
  const listeners = new Set<(languages: readonly string[]) => void>();
  return {
    current: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(languages) {
      current = languages;
      for (const l of listeners) l(languages);
    },
  };
}
