// Where the language preference is kept and where the system's
// languages come from. Same shape as the theme adapters: the real
// ones are defensive (storage and navigator can throw in sandboxes),
// and tests pass in-memory fakes.

import { LANGUAGE_CHANGED_AT_KEY, LANGUAGE_STORAGE_KEY, parseLanguagePreference, type LanguagePreference } from './types';

export interface LanguageStorage {
  read(): LanguagePreference;
  /**
   * Keep the preference. `changedAt` is when it was chosen (ISO, UTC):
   * now, unless it came from the account, which keeps its own time.
   */
  write(preference: LanguagePreference, changedAt?: string): void;
  /** When the kept preference was chosen; null if never chosen here. */
  readChangedAt?(): string | null;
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
    write(preference, changedAt = new Date().toISOString()) {
      try {
        storage?.setItem(LANGUAGE_STORAGE_KEY, preference);
        storage?.setItem(LANGUAGE_CHANGED_AT_KEY, changedAt);
      } catch {
        // Private mode or a full quota: the choice still holds for this session.
      }
    },
    readChangedAt() {
      try {
        return storage?.getItem(LANGUAGE_CHANGED_AT_KEY) ?? null;
      } catch {
        return null;
      }
    },
  };
}

export function createInMemoryLanguageStorage(initial: LanguagePreference = 'system', initialChangedAt: string | null = null): LanguageStorage {
  let current = initial;
  let changedAt = initialChangedAt;
  return {
    read: () => current,
    write: (preference, at = new Date().toISOString()) => {
      current = preference;
      changedAt = at;
    },
    readChangedAt: () => changedAt,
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
