/**
 * StudyKit v0.4 — `V04Shell` (converged)
 *
 * The single production shell. One header, one mode-aware sidebar,
 * and one active surface selected by AppLocation.
 *
 * Structure:
 *
 *   <V04Shell>
 *     <header>           ← global workspace controls
 *     <aside>            ← Study or Research navigation
 *     <active-surface>   ← exactly one v0.4 router surface
 *   </V04Shell>
 *
 * The v0.3 body is mounted only as a narrow compatibility leaf for
 * Study Lecture Focus. AppLocation remains the production navigation
 * source of truth; legacy `sidebarMode` does not drive this shell.
 *
 * Workspace Entry (`<V04Entry>`) is a sibling component that
 * hosts the no-account / no-signed-in-user path. The top-level
 * `<App>` picks one of the two based on `useWorkspaceFlavour()`
 * and `useAuth()`.
 */

import React from 'react';
import { useAuth } from '../../lib/auth';
import { useStore } from '../../store/useStore';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { LanguageSwitcher } from '../LanguageSwitcher';
import { createDesktopAiSettingsApi } from '../../platforms/desktop/desktopCloudAi';
import { useT, errorText } from '../../shared/i18n';
import { LogoMarkWithWordmark } from '../../components/ui/Logo';
import { ModeSwitch } from './ModeSwitch';
import { workspaceFlavour, useWorkspaceFlavour } from '../../application/workspaceFlavour';
import { locationStore, useLocation } from './locationStore';
import { makeAppLocation } from '../../domain/workspace';
import { IntentCapsuleProvider } from '../../features/ai/ui/IntentCapsuleProvider';
import { openCapsule } from '../../features/ai/ui/openCapsule';
import { isFeatureEnabled } from '../feature-flags';
import { StudyWiring } from './studyWiring';
import { CollaborationWiring } from './collaborationWiring';
import { StudyRouter } from './studyRouter';
import { ResearchWiring } from './researchWiring';
import { ResearchRouter } from './researchRouter';
import { PersonalRouter } from './personalRouter';
import { CanvasUseCasesProvider } from './canvasWiringContext';
import { useDesktopWorkspace } from './desktopWorkspaceContext';
import { QuickCapturePanel } from './QuickCapturePanel';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import { isCourseBoardLocation, isWorkbenchLocation } from './workbenchRoutes';
import { HeaderAskButton } from './HeaderAskButton';
import { HeaderAddMenu } from './HeaderAddMenu';
import { listen } from '@tauri-apps/api/event';
import './v04.css';

// ---------------------------------------------------------------------------
// Workspace Entry (no account)
// ---------------------------------------------------------------------------

export interface V04EntryProps {
  /**
   * The v0.3 login/register hooks. We pass them through so the
   * entry is the *only* place that knows about auth; the
   * sign-in form lives in `WorkspaceEntryAuthForm` below.
   */
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, display_name?: string) => Promise<void>;
  /**
   * Render the legacy v0.3 `<AuthPage>` for users who prefer it.
   * Shown in a collapsed `<details>` so the v04 entry is the
   * default but we don't have to delete the legacy flow.
   * Optional — when omitted the v04 entry is the only sign-in
   * surface.
   */
  renderLegacyAuth?: () => React.ReactNode;
}

export function V04Entry(props: V04EntryProps): React.ReactElement {
  const { login, register, renderLegacyAuth } = props;
  const t = useT();
  const desktopWorkspace = useDesktopWorkspace();
  // The default name becomes the user's own content, so it is written
  // in the language they are using when the workspace is created.
  const [workspaceName, setWorkspaceName] = React.useState(() => t('entry.native.defaultName'));
  const handleOpenLocal = (): void => {
    workspaceFlavour.openLocal();
    locationStore.replace(
      makeAppLocation({ mode: 'study', surface: 'study-home' }),
    );
  };
  if (desktopWorkspace.enabled) {
    const { state } = desktopWorkspace;
    const busy = state.kind === 'restoring' || state.kind === 'choosing';
    const error =
      state.kind === 'error'
        ? state.message
        : state.kind === 'needs_workspace'
          ? state.message
          : undefined;
    return (
      <div className="auth-container v04-entry" data-testid="v04-entry">
        <div className="v04-entry-card glass-dialog">
          <header className="v04-entry-header">
            <LogoMarkWithWordmark size="md" />
            <div className="v04-entry-header-controls">
              <LanguageSwitcher />
              <ThemeSwitcher size="compact" />
            </div>
          </header>
          <h1>{t('entry.title')}</h1>
          <p className="v04-entry-lede">{t('entry.native.lede')}</p>
          <label className="v04-native-workspace-name" htmlFor="native-workspace-name">
            {t('entry.native.nameLabel')}
            <input
              id="native-workspace-name"
              value={workspaceName}
              onChange={(event) => {
                setWorkspaceName(event.target.value);
                desktopWorkspace.clearError();
              }}
              disabled={busy}
            />
          </label>
          <div className="v04-entry-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || workspaceName.trim().length === 0}
              onClick={() => void desktopWorkspace.createWorkspace(workspaceName)}
              data-testid="v04-entry-create-native"
            >
              {state.kind === 'choosing' && state.operation === 'create'
                ? t('entry.native.choosingFolder')
                : t('entry.native.create')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void desktopWorkspace.openWorkspace()}
              data-testid="v04-entry-open-native"
            >
              {state.kind === 'choosing' && state.operation === 'open'
                ? t('entry.native.choosingFolder')
                : t('entry.native.openExisting')}
            </button>
          </div>
          {state.kind === 'restoring' ? (
            <p role="status" className="v04-entry-status">
              {t('entry.native.restoring')}
            </p>
          ) : null}
          {error ? (
            <div className="v04-entry-error" role="alert" aria-live="polite">
              <p>{error}</p>
              {state.kind === 'error' && (state.operation ?? 'restore') === 'restore' ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void desktopWorkspace.retryRestore()}
                >
                  {t('entry.native.retryRestore')}
                </button>
              ) : null}
            </div>
          ) : null}
          <p className="v04-native-alpha-note">{t('entry.native.alphaNote')}</p>
          <WorkspaceFacts storage={t('entry.native.storage')} />
        </div>
      </div>
    );
  }
  return (
    <div className="auth-container v04-entry" data-testid="v04-entry">
      <div className="v04-entry-card glass-dialog">
        <header className="v04-entry-header">
          <LogoMarkWithWordmark size="md" />
          <div className="v04-entry-header-controls">
            <LanguageSwitcher />
            <ThemeSwitcher size="compact" />
          </div>
        </header>
        <h1>{t('entry.title')}</h1>
        <p className="v04-entry-lede">{t('entry.web.lede')}</p>
        <div className="v04-entry-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleOpenLocal}
            data-testid="v04-entry-open-local"
          >
            {t('entry.web.openLocal')}
          </button>
        </div>
        <WorkspaceFacts storage={t('entry.web.storage')} />
        <details className="v04-entry-legacy">
          <summary>{t('entry.web.signInSummary')}</summary>
          <WorkspaceEntryAuthForm login={login} register={register} />
          {renderLegacyAuth ? renderLegacyAuth() : null}
        </details>
      </div>
    </div>
  );
}

function WorkspaceFacts({ storage }: { storage: string }): React.ReactElement {
  const t = useT();
  return (
    <section className="v04-workspace-facts" aria-labelledby="workspace-facts-title">
      <h2 id="workspace-facts-title">{t('entry.facts.title')}</h2>
      <dl>
        <div><dt>{t('entry.facts.storedIn')}</dt><dd>{storage}</dd></div>
        <div><dt>{t('entry.facts.aiScope')}</dt><dd>{t('entry.facts.aiScopeValue')}</dd></div>
        <div><dt>{t('entry.facts.aiChanges')}</dt><dd>{t('entry.facts.aiChangesValue')}</dd></div>
      </dl>
    </section>
  );
}

function WorkspaceEntryAuthForm(props: V04EntryProps): React.ReactElement {
  const { login, register } = props;
  const t = useT();
  const [isLogin, setIsLogin] = React.useState(true);
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [displayName, setDisplayName] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isLogin) {
        await login(email, password);
      } else {
        await register(email, password, displayName || undefined);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={handleSubmit} data-testid="v04-entry-auth-form">
      <label>
        {t('auth.email')}
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        {t('auth.password')}
        <input
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {!isLogin && (
        <label>
          {t('auth.displayName')}
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="v04-entry-error">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {isLogin ? t('auth.signIn') : t('auth.createAccount')}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => setIsLogin(!isLogin)}
        disabled={busy}
      >
        {isLogin ? t('auth.needAccount') : t('auth.haveAccount')}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// The actual shell — one header, one body.
// ---------------------------------------------------------------------------

export interface V04ShellProps {
  /**
   * Optional narrow compatibility leaf. Production supplies the
   * legacy Study body only for `study/lecture`; all other surfaces
   * are owned by the v0.4 routers.
   */
  children: React.ReactNode;
}

export function V04Shell(props: V04ShellProps): React.ReactElement {
  const t = useT();
  const [captureOpen, setCaptureOpen] = React.useState(false);
  const flavour = useWorkspaceFlavour();
  const desktopWorkspace = useDesktopWorkspace();
  const desktopAiApi = React.useMemo(() => (desktopWorkspace.enabled ? createDesktopAiSettingsApi() : undefined), [desktopWorkspace.enabled]);
  const desktopReady = desktopWorkspace.enabled && desktopWorkspace.state.kind === 'ready';
  React.useEffect(() => {
    if (!desktopWorkspace.enabled) return;
    let unlisten: (() => void) | undefined;
    void listen('studykit://quick-capture', () => setCaptureOpen(true)).then((fn) => { unlisten = fn; });
    return () => unlisten?.();
  }, [desktopWorkspace.enabled]);
  const auth = useAuth();
  // Settings (one page): AI keys where they can be set, and the desktop's data.
  const settingsAi = React.useMemo(
    () => (desktopReady ? { api: desktopAiApi!, keyPlace: 'device' as const } : flavour === 'sync' && auth.user ? {} : null),
    [desktopReady, desktopAiApi, flavour, auth.user],
  );
  const createBackup = desktopWorkspace.createBackup;
  const switchWorkspace = desktopWorkspace.switchWorkspace;
  const settingsData = React.useMemo(
    () => (desktopReady ? { createBackup, switchWorkspace: () => void switchWorkspace() } : null),
    [desktopReady, createBackup, switchWorkspace],
  );
  const location = useLocation();
  const syncStatus = useStore((s) => s.syncStatus);
  const saveStatusText = t(
    syncStatus === 'synced'
      ? 'shell.save.synced'
      : syncStatus === 'pending'
        ? 'shell.save.pending'
        : syncStatus === 'error'
          ? 'shell.save.error'
          : flavour === 'local'
            ? 'shell.save.localOnly'
            : 'shell.save.offline',
  );
  // A project (its board) fills the area: no shell side bar (v0.6 W6).
  const workbenchActive = isWorkbenchLocation(location) || isCourseBoardLocation(location);

  return (
    <div className="app-layout v04-shell" data-testid="v04-shell" data-mode={location.mode} data-flavour={flavour}>
      <a href="#main-content" className="skip-to-content">
        {t('shell.skipToContent')}
      </a>
      <header className="app-header glass-header v04-header" data-testid="v04-header">
        <div className="logo">
          <LogoMarkWithWordmark size="md" />
        </div>
        <ModeSwitch />
        <div className="spacer" />
        <div className="header-right">
          <span
            className={`v04-flavour-pill flavour-${flavour}`}
            data-testid="v04-flavour-pill"
            title={desktopWorkspace.enabled && desktopWorkspace.state.kind === 'ready'
              ? t('shell.storedIn', { path: desktopWorkspace.state.summary.root })
              : undefined}
          >
            {desktopWorkspace.enabled && desktopWorkspace.state.kind === 'ready'
              ? t('shell.flavour.native', { name: desktopWorkspace.state.summary.manifest.displayName })
              : flavour === 'local'
                ? t('shell.flavour.local')
                : t('shell.flavour.sync')}
          </span>
          <span
            className="sync-indicator"
            role="status"
            aria-label={t('shell.save.label', { status: saveStatusText })}
            data-testid="v04-sync-status"
          >
            <span className={`dot ${syncStatus}`} />
            {saveStatusText}
          </span>
          <LanguageSwitcher />
          <ThemeSwitcher size="compact" />
          <HeaderAddMenu />
          {desktopWorkspace.enabled && desktopWorkspace.state.kind === 'ready' ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              title={
                desktopWorkspace.system.shortcut?.available
                  ? t('shell.captureTitleWithShortcut', { shortcut: desktopWorkspace.system.shortcut.shortcut })
                  : desktopWorkspace.system.shortcut?.error ?? t('shell.captureTitle')
              }
              onClick={() => setCaptureOpen(true)}
            >
              {t('shell.capture')}
            </button>
          ) : null}
          <HeaderAskButton container={location.container ?? null} />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-current={location.surface === 'settings' ? 'page' : undefined}
            onClick={() => locationStore.push(makeAppLocation({ mode: location.mode, surface: 'settings' }))}
            data-testid="v04-settings"
          >
            {t('settings.button')}
          </button>
          {desktopWorkspace.enabled && desktopWorkspace.state.kind === 'ready' ? (
            <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void desktopWorkspace.switchWorkspace()}
              data-testid="v04-switch-workspace"
            >
              {t('shell.switchWorkspace')}
            </button>
            </>
          ) : flavour === 'sync' && auth.user ? (
            <>
              <span className="text-sm text-muted">
                {auth.user.display_name || auth.user.email}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  auth.logout();
                  workspaceFlavour.signOut();
                }}
                data-testid="v04-signout"
              >
                {t('shell.signOut')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                workspaceFlavour.signOut();
                auth.logout();
              }}
              data-testid="v04-switch-workspace"
            >
              {t('shell.switchWorkspace')}
            </button>
          )}
          {desktopWorkspace.state.kind === 'ready' &&
          desktopWorkspace.state.actionError ? (
            <span role="alert" className="v04-header-error">
              {desktopWorkspace.state.actionError}
            </span>
          ) : null}
        </div>
      </header>
      <main id="main-content" className="v04-body" data-testid="v04-body">
        {desktopWorkspace.enabled &&
        desktopWorkspace.system.legacy &&
        desktopWorkspace.system.legacy.count > 0 &&
        !desktopWorkspace.system.migration ? (
          <section className="v04-migration-banner" aria-label={t('shell.migration.label')}>
            <div>
              <strong>{t('shell.migration.title')}</strong>
              <span>{t('shell.migration.body', { count: desktopWorkspace.system.legacy.count })}</span>
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => void desktopWorkspace.migrateLegacyData()}>
              {t('shell.migration.action')}
            </button>
          </section>
        ) : null}
        {/* The wiring providers are shared by the single active router
            surface and the optional Study Lecture compatibility leaf. */}
        <StudyWiring>
          <ResearchWiring>
            <CollaborationWiring>
              <CanvasUseCasesProvider>
                <div className={`v04-workspace-layout${workbenchActive ? ' v04-workspace-layout--workbench' : ''}`}>
                  {workbenchActive ? null : <WorkspaceSidebar />}
                  <div className="v04-active-surface" data-testid="v04-active-surface">
                    <React.Suspense fallback={<p className="v04-route-loading sk-delayed-fallback" role="status">{t('shell.loading')}</p>}>
                      <StudyRouter />
                      <ResearchRouter />
                      <PersonalRouter ai={settingsAi} data={settingsData} />
                    </React.Suspense>
                    {props.children ? <div className="v04-legacy-leaf">{props.children}</div> : null}
                  </div>
                </div>
              </CanvasUseCasesProvider>
            </CollaborationWiring>
          </ResearchWiring>
        </StudyWiring>
      </main>
      {/* Mount-once Universal Intent Capsule (WP-03). The provider
          returns `null` when the `v04Assistant` flag is off, so the
          v0.3 / WP-02 surface tree is byte-for-byte identical with
          the flag off. */}
      <IntentCapsuleProvider />
      <QuickCapturePanel open={captureOpen} onClose={() => setCaptureOpen(false)} />
    </div>
  );
}
