import React from 'react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import {
  I18nProvider,
  createFakeSystemLanguageSource,
  createInMemoryLanguageStorage,
  createTranslator,
  isLocaleLoaded,
  loadLocale,
  localeFromSystem,
  parseLanguagePreference,
  useI18n,
  type LanguagePreference,
  type Locale,
} from './index';
import { enGB, type MessageValue } from './messages/en-GB';
import { zhCN } from './messages/zh-CN';
import { __setLocaleLoaderForTests, type MessageTable } from './translate';

/** Every translated table; the type fails to compile if a language is left out. */
const TRANSLATIONS: Record<Exclude<Locale, 'en-GB'>, MessageTable> = { 'zh-CN': zhCN };

beforeEach(async () => {
  await loadLocale('zh-CN');
});
afterEach(() => __setLocaleLoaderForTests('zh-CN', null));

describe('i18n — choosing the language', () => {
  it('follows the system: Chinese first means Chinese, anything else British English', () => {
    expect(localeFromSystem(['zh-CN', 'en-GB'])).toBe('zh-CN');
    expect(localeFromSystem(['zh-TW'])).toBe('zh-CN');
    expect(localeFromSystem(['zh'])).toBe('zh-CN');
    expect(localeFromSystem(['en-US', 'zh-CN'])).toBe('en-GB');
    expect(localeFromSystem(['fr-FR'])).toBe('en-GB');
    expect(localeFromSystem([])).toBe('en-GB');
  });

  it('ignores stored values it does not know', () => {
    expect(parseLanguagePreference('zh-CN')).toBe('zh-CN');
    expect(parseLanguagePreference('klingon')).toBe('system');
    expect(parseLanguagePreference(null)).toBe('system');
  });
});

describe('i18n — strings', () => {
  it('fills in values and formats numbers for the language', () => {
    expect(createTranslator('en-GB').t('shell.storedIn', { path: '/tmp/x' })).toBe('Stored in /tmp/x');
    expect(createTranslator('en-GB').t('shell.migration.body', { count: 1200 })).toMatch(/^1,200 local records found/);
    expect(createTranslator('zh-CN').t('shell.migration.body', { count: 3 })).toMatch(/^找到 3 条本地记录/);
  });

  it('picks the singular or plural form', () => {
    const { t } = createTranslator('en-GB');
    expect(t('shell.migration.body', { count: 1 })).toMatch(/^1 local record found/);
    expect(t('shell.migration.body', { count: 2 })).toMatch(/^2 local records found/);
  });

  it('falls back to British English for a missing translation', async () => {
    await loadLocale('zh-CN');
    const zh = zhCN as Record<string, MessageValue>;
    const saved = zh['shell.capture'];
    delete zh['shell.capture'];
    try {
      expect(createTranslator('zh-CN').t('shell.capture')).toBe('Capture');
    } finally {
      zh['shell.capture'] = saved!;
    }
  });

  it('formats dates the British and the Chinese way', () => {
    const d = new Date(2026, 11, 2, 16, 30);
    expect(createTranslator('en-GB').format.date(d)).toBe('2 Dec 2026');
    expect(createTranslator('zh-CN').format.date(d)).toBe('2026年12月2日');
    expect(createTranslator('en-GB').format.relative(d.getTime() - 3 * 60_000, d)).toBe('3 minutes ago');
    expect(createTranslator('zh-CN').format.relative(d.getTime() - 3 * 60_000, d)).toBe('3分钟前');
  });
});

describe('i18n — translation tables', () => {
  const placeholders = (value: MessageValue): string[] => {
    const texts = typeof value === 'string' ? [value] : Object.values(value);
    return [...new Set(texts.flatMap((s) => [...(s ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)))].sort();
  };

  for (const [locale, table] of Object.entries(TRANSLATIONS)) {
    it(`${locale} translates every key`, () => {
      const missing = Object.keys(enGB).filter((key) => !(key in table));
      expect(missing).toEqual([]);
    });

    it(`${locale} uses the same placeholders as British English`, () => {
      const mismatched = Object.entries(table)
        .filter(([key, value]) => {
          const base = enGB[key as keyof typeof enGB];
          // `{count}` may be left out where a language does not repeat the number.
          const strip = (xs: string[]) => xs.filter((x) => x !== 'count');
          return JSON.stringify(strip(placeholders(value!))) !== JSON.stringify(strip(placeholders(base)));
        })
        .map(([key]) => key);
      expect(mismatched).toEqual([]);
    });
  }
});

function Probe(): React.ReactElement {
  const { t, locale, setPreference } = useI18n();
  return (
    <div>
      <span data-testid="text">{t('mode.study')}</span>
      <span data-testid="locale">{locale}</span>
      {(['system', 'en-GB', 'zh-CN'] as LanguagePreference[]).map((p) => (
        <button key={p} type="button" onClick={() => setPreference(p)}>{p}</button>
      ))}
    </div>
  );
}

describe('i18n — provider', () => {
  it('switches language in place, remembers the choice, and sets <html lang>', async () => {
    const storage = createInMemoryLanguageStorage();
    const systemLanguage = createFakeSystemLanguageSource(['en-US']);
    render(<I18nProvider adapters={{ storage, systemLanguage }}><Probe /></I18nProvider>);
    expect(screen.getByTestId('text').textContent).toBe('Study');
    expect(document.documentElement.lang).toBe('en-GB');

    act(() => screen.getByText('zh-CN').click());
    expect(await screen.findByText('学习')).toBeTruthy();
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(storage.read()).toBe('zh-CN');
  });

  it('on "system", follows a system language change while running', async () => {
    const systemLanguage = createFakeSystemLanguageSource(['en-GB']);
    render(<I18nProvider adapters={{ storage: createInMemoryLanguageStorage(), systemLanguage }}><Probe /></I18nProvider>);
    act(() => systemLanguage.set(['zh-Hans-CN']));
    expect(await screen.findByText('zh-CN', { selector: '[data-testid=locale]' })).toBeTruthy();
  });

  it('a pinned language ignores the system', () => {
    const systemLanguage = createFakeSystemLanguageSource(['zh-CN']);
    render(<I18nProvider adapters={{ storage: createInMemoryLanguageStorage('en-GB'), systemLanguage }}><Probe /></I18nProvider>);
    expect(screen.getByTestId('locale').textContent).toBe('en-GB');
  });

  it('without a provider, components get British English', () => {
    render(<Probe />);
    expect(screen.getByTestId('text').textContent).toBe('Study');
  });
});

describe('i18n — loading languages on demand', () => {
  function deferred() {
    let resolveIt!: (table: MessageTable) => void;
    let rejectIt!: (error: Error) => void;
    const promise = new Promise<MessageTable>((res, rej) => {
      resolveIt = res;
      rejectIt = rej;
    });
    return { promise, resolve: resolveIt, reject: rejectIt };
  }

  it('a language that is loaded before the first render shows at once', async () => {
    await loadLocale('zh-CN');
    render(<I18nProvider adapters={{ storage: createInMemoryLanguageStorage('zh-CN'), systemLanguage: createFakeSystemLanguageSource() }}><Probe /></I18nProvider>);
    expect(screen.getByTestId('text').textContent).toBe('学习');
  });

  it('while the new language loads, the current one stays; then everything switches together', async () => {
    const load = deferred();
    __setLocaleLoaderForTests('zh-CN', () => load.promise);
    expect(isLocaleLoaded('zh-CN')).toBe(false);
    render(<I18nProvider adapters={{ storage: createInMemoryLanguageStorage(), systemLanguage: createFakeSystemLanguageSource() }}><Probe /></I18nProvider>);

    act(() => screen.getByText('zh-CN').click());
    expect(screen.getByTestId('text').textContent).toBe('Study');
    expect(screen.getByTestId('locale').textContent).toBe('en-GB');
    expect(document.documentElement.lang).toBe('en-GB');

    await act(async () => load.resolve(zhCN));
    expect(screen.getByTestId('text').textContent).toBe('学习');
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('a language that fails to load leaves the interface as it was, and can be tried again', async () => {
    const first = deferred();
    __setLocaleLoaderForTests('zh-CN', () => first.promise);
    render(<I18nProvider adapters={{ storage: createInMemoryLanguageStorage(), systemLanguage: createFakeSystemLanguageSource() }}><Probe /></I18nProvider>);
    act(() => screen.getByText('zh-CN').click());
    await act(async () => first.reject(new Error('chunk failed')));
    expect(screen.getByTestId('text').textContent).toBe('Study');

    __setLocaleLoaderForTests('zh-CN', async () => zhCN);
    act(() => screen.getByRole('button', { name: 'en-GB' }).click());
    act(() => screen.getByRole('button', { name: 'zh-CN' }).click());
    expect(await screen.findByText('学习')).toBeTruthy();
  });

  it('loads each language once, however often it is asked for', async () => {
    let calls = 0;
    __setLocaleLoaderForTests('zh-CN', async () => {
      calls += 1;
      return zhCN;
    });
    await Promise.all([loadLocale('zh-CN'), loadLocale('zh-CN'), loadLocale('zh-CN')]);
    await loadLocale('zh-CN');
    expect(calls).toBe(1);
  });

  it('only British English is imported statically; other tables stay out of the first screen', () => {
    const root = resolve(__dirname, '../..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    walk(root);
    const offenders = files.filter((file) => {
      const code = readFileSync(file, 'utf8');
      return /^\s*(import|export)\b[^;]*from\s+['"][^'"]*messages\/(?!en-GB)[^'"]+['"]/m.test(code);
    });
    expect(offenders).toEqual([]);
  });
});
