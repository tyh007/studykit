// LanguageSwitcher — the interface-language control, next to the theme
// switch in the header and on the workspace entry screen.
//
// A native <select>: keyboard and screen-reader support for free, and
// the list shows each language in its own name so it can be found from
// any interface language. "System" names the language it currently
// resolves to.

import React from 'react';
import { LOCALE_ENDONYMS, LOCALE_SHORT_ENDONYMS, SUPPORTED_LOCALES, parseLanguagePreference, useI18n } from '../shared/i18n';

export interface LanguageSwitcherProps {
  className?: string;
}

export function LanguageSwitcher({ className }: LanguageSwitcherProps): React.ReactElement {
  const { preference, systemLocale, setPreference, t } = useI18n();
  return (
    <select
      className={['sk-language-select', className].filter(Boolean).join(' ')}
      value={preference}
      onChange={(event) => setPreference(parseLanguagePreference(event.target.value))}
      aria-label={t('language.label')}
      title={t('language.label')}
      data-testid="language-switcher"
    >
      <option value="system">{t('language.system', { language: LOCALE_SHORT_ENDONYMS[systemLocale] })}</option>
      {SUPPORTED_LOCALES.map((locale) => (
        <option key={locale} value={locale} lang={locale}>
          {LOCALE_ENDONYMS[locale]}
        </option>
      ))}
    </select>
  );
}
