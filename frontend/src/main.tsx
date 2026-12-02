import React from 'react';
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

const themeAdapters = {
  storage: createLocalStorageThemeStorage(),
  systemTheme: createMatchMediaSystemThemeSource(),
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider adapters={themeAdapters}>
      <DesktopWorkspaceProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </DesktopWorkspaceProvider>
    </ThemeProvider>
  </React.StrictMode>
);
