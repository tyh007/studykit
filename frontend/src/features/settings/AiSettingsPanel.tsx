/**
 * v0.6 — the AI settings panel: choose the provider and model, give your
 * own key, and test it with a short real reply. Opened from the header
 * when signed in to an account, or in the desktop app's local workspace.
 */

import React from 'react';
import { createPortal } from 'react-dom';
import {
  checkAiSettings,
  loadAiSettings,
  modelFor,
  removeAiSettings,
  saveAiSettings,
  type AiProfile,
  type AiProviderOption,
  type AiSettingsApi,
  type AiTestResult,
} from '../../application/ai/aiSettings';
import { useT } from '../../shared/i18n';
import './aiSettings.css';

type Loaded = { readonly providers: readonly AiProviderOption[]; readonly current: AiProfile | null };

export function AiSettingsPanel(props: {
  readonly api: AiSettingsApi;
  readonly onClose: () => void;
  /** Where the key is kept: on the StudyKit server (account) or on this computer (desktop). */
  readonly keyPlace?: 'server' | 'device';
}): React.ReactElement {
  const { api, onClose, keyPlace = 'server' } = props;
  const t = useT();
  const [loaded, setLoaded] = React.useState<Loaded | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [provider, setProvider] = React.useState('');
  const [model, setModel] = React.useState('');
  const [baseUrl, setBaseUrl] = React.useState('');
  const [apiKey, setApiKey] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ readonly tone: 'ok' | 'error'; readonly text: string } | null>(null);
  const [models, setModels] = React.useState<readonly string[]>([]);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const panelRef = React.useRef<HTMLElement | null>(null);

  const fill = React.useCallback((next: Loaded) => {
    setLoaded(next);
    const first = next.current?.provider ?? next.providers[0]?.id ?? '';
    setProvider(first);
    setModel(modelFor(first, next.current));
    setBaseUrl(next.current?.baseUrl ?? '');
    setApiKey('');
  }, []);

  React.useEffect(() => {
    let live = true;
    loadAiSettings(api).then(
      (next) => live && fill(next),
      (error: unknown) => live && setLoadError(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, [api, fill]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const option = loaded?.providers.find((p) => p.id === provider) ?? null;
  const label = (p: AiProviderOption) => (p.custom ? t('aiSettings.customProvider') : p.label);
  const current = loaded?.current ?? null;
  const keepsKey = current !== null && current.provider === provider && current.credentialMask !== null;

  const chooseProvider = (next: string) => {
    setProvider(next);
    setModel(modelFor(next, current));
    setModels([]);
    setMessage(null);
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    void run(model);
  };

  /** Save with this model and test it; a model picked from the list is saved straight away. */
  const run = async (modelName: string) => {
    if (!loaded || !option || busy) return;
    const input = { provider, model: modelName, baseUrl: option.custom ? baseUrl : undefined, apiKey };
    const problem = checkAiSettings(input, current, option.custom);
    if (problem) {
      setMessage({ tone: 'error', text: t(`aiSettings.problem.${problem}`) });
      return;
    }
    setBusy(true);
    setMessage(null);
    setModels([]);
    try {
      const { profile, test } = await saveAiSettings(api, current, input, label(option));
      setLoaded({ ...loaded, current: profile });
      setApiKey('');
      showTest(test);
    } catch (error) {
      setMessage({ tone: 'error', text: t('aiSettings.saveFailed', { error: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setBusy(false);
    }
  };

  const showTest = (test: AiTestResult) => {
    if (test.ok) {
      setMessage({ tone: 'ok', text: t('aiSettings.ok') });
    } else if (test.error === null) {
      setMessage(test.models.length > 0 ? { tone: 'ok', text: t('aiSettings.pick') } : { tone: 'error', text: t('aiSettings.noList') });
      setModels(test.models);
    } else {
      setMessage({ tone: 'error', text: t('aiSettings.failed', { error: test.error }) });
      setModels(test.models);
    }
  };

  const remove = async () => {
    if (!loaded || !current) return;
    setBusy(true);
    try {
      await removeAiSettings(api, current);
      fill({ ...loaded, current: null });
      setMessage({ tone: 'ok', text: t('aiSettings.removed') });
    } catch (error) {
      setMessage({ tone: 'error', text: t('aiSettings.saveFailed', { error: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  };

  // In the page body: the header's glass effect would otherwise hold a fixed panel inside it.
  return createPortal(
    <div className="sk-ai-settings-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="sk-ai-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sk-ai-settings-title"
        onMouseDown={(event) => event.stopPropagation()}
        data-testid="ai-settings"
      >
        <header>
          <h2 id="sk-ai-settings-title">{t('aiSettings.title')}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} data-testid="ai-settings-close">
            {t('aiSettings.close')}
          </button>
        </header>
        <p className="sk-ai-settings-note">{t('aiSettings.intro')}</p>

        {loadError ? (
          <p role="alert" className="sk-ai-settings-message is-error">{t('aiSettings.loadFailed', { error: loadError })}</p>
        ) : !loaded ? (
          <p className="sk-ai-settings-note">{t('aiSettings.loading')}</p>
        ) : (
          <>
            <p className="sk-ai-settings-current" data-testid="ai-settings-current">
              {current
                ? t('aiSettings.current', {
                    provider: loaded.providers.find((p) => p.id === current.provider)?.label ?? current.provider,
                    model: current.model,
                  })
                : t('aiSettings.none')}
              {current?.credentialMask ? <span> · {t('aiSettings.currentKey', { mask: current.credentialMask })}</span> : null}
            </p>
            <form onSubmit={save} className="sk-ai-settings-form">
              <label>
                <span>{t('aiSettings.provider')}</span>
                <select value={provider} onChange={(e) => chooseProvider(e.target.value)} data-testid="ai-settings-provider">
                  {loaded.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {label(p)}
                    </option>
                  ))}
                </select>
              </label>
              {option?.custom ? (
                <label>
                  <span>{t('aiSettings.address')}</span>
                  <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={t('aiSettings.addressPlaceholder')} data-testid="ai-settings-address" />
                </label>
              ) : null}
              <label>
                <span>{t('aiSettings.model')}</span>
                <input value={model} onChange={(e) => setModel(e.target.value)} autoComplete="off" spellCheck={false} data-testid="ai-settings-model" />
                <small>{t('aiSettings.modelHint')}</small>
              </label>
              <label>
                <span>{t('aiSettings.key')}</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={keepsKey ? t('aiSettings.keyKeep') : ''}
                  data-testid="ai-settings-key"
                />
                <small>{t(keyPlace === 'device' ? 'aiSettings.keyNoteDevice' : 'aiSettings.keyNote')}</small>
              </label>
              <div className="sk-ai-settings-actions">
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy} data-testid="ai-settings-save">
                  {busy ? t('aiSettings.saving') : t('aiSettings.save')}
                </button>
              </div>
            </form>

            {message ? (
              <p role={message.tone === 'error' ? 'alert' : 'status'} className={`sk-ai-settings-message is-${message.tone}`} data-testid="ai-settings-message">
                {message.text}
              </p>
            ) : null}
            {models.length > 0 ? (
              <div className="sk-ai-settings-models" data-testid="ai-settings-models">
                <span>{t('aiSettings.models')}</span>
                {models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => {
                      setModel(m);
                      void run(m);
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            ) : null}

            {current ? (
              <div className="sk-ai-settings-remove">
                {confirmRemove ? (
                  <>
                    <span>{t('aiSettings.removeConfirm')}</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void remove()} disabled={busy} data-testid="ai-settings-remove-yes">
                      {t('aiSettings.removeYes')}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmRemove(false)}>
                      {t('aiSettings.removeNo')}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmRemove(true)} data-testid="ai-settings-remove">
                    {t('aiSettings.remove')}
                  </button>
                )}
              </div>
            ) : null}
          </>
        )}
      </aside>
    </div>,
    document.body,
  );
}
