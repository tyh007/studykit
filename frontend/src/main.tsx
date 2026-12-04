import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { AuthProvider } from './lib/auth';
import { initSyncDetection } from './lib/sync';
import App from './App';
import { configureFeatureFlagRuntimeDefaults, DESKTOP_DEFAULT_FLAGS } from './app/feature-flags';
import { DesktopWorkspaceProvider } from './app/v04/desktopWorkspaceContext';
import { isDesktopRuntime } from './platforms/runtime';
import {
  ThemeProvider,
  createLocalStorageThemeStorage,
  createMatchMediaSystemThemeSource,
} from './shared/theme';
import {
  I18nProvider,
  createLocalStorageLanguageStorage,
  createNavigatorLanguageSource,
  loadLocale,
  resolveLocale,
} from './shared/i18n';
import './index.css';

// The Web rollout remains opt-in, while the desktop Alpha opens
// directly into the local-first product with the v0.5 Research
// workbench (rollout plan, stage A). Collaboration and its remote
// gateway remain opt-in.
if (isDesktopRuntime()) {
  configureFeatureFlagRuntimeDefaults(DESKTOP_DEFAULT_FLAGS);
}

// Initialize sync/offline detection
initSyncDetection();

const i18nAdapters = {
  storage: createLocalStorageLanguageStorage(),
  systemLanguage: createNavigatorLanguageSource(),
};

const themeAdapters = {
  storage: createLocalStorageThemeStorage(),
  systemTheme: createMatchMediaSystemThemeSource(),
};

// Development only: `?icons` opens the icon gallery instead of the app.
const showIconGallery = import.meta.env.DEV && new URLSearchParams(window.location.search).has('icons');
const IconGallery = showIconGallery ? lazy(() => import('./components/ui/IconGallery')) : null;

// Load the starting language's strings before the first render, so a
// Chinese interface never flashes English. Only languages other than
// British English need this; if loading fails the app starts in English.
const startLocale = resolveLocale(i18nAdapters.storage.read(), i18nAdapters.systemLanguage.current());
void loadLocale(startLocale)
  .catch(() => undefined)
  .then(render);

function render(): void {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <I18nProvider adapters={i18nAdapters}>
        <ThemeProvider adapters={themeAdapters}>
          {IconGallery ? (
            <Suspense fallback={null}>
              <IconGallery />
            </Suspense>
          ) : (
            <DesktopWorkspaceProvider>
              <AuthProvider>
                <App />
              </AuthProvider>
            </DesktopWorkspaceProvider>
          )}
        </ThemeProvider>
      </I18nProvider>
    </React.StrictMode>,
  );
}
