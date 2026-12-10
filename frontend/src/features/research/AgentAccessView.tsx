/**
 * StudyKit v0.5 P6b — let AI agents on this computer (Claude Desktop,
 * Claude Code, …) use a project, under StudyKit's rules.
 *
 * Two switches: agent access for this computer (starts the local
 * endpoint), and sharing this project. Then how to connect, what agents
 * can and can't do, proposals waiting for review, and recent requests.
 */

import React from 'react';
import './provenance.css';
import { useResearchDeps } from './researchContext';
import { isProjectShared, recentActivity, setProjectShared, subscribeAgentAccess } from '../../application/research/mcp/agentAccess';
import { pendingProposals } from '../../application/research/mcp/agentTools';
import { decideDraft, listPointProposals, type PointProposal } from '../../application/research/mcp/agentProposals';
import { useCurrentUserId } from '../../lib/auth';
import { errorText } from '../../shared/i18n/errorText';
import type { McpStatus } from '../../platforms/desktop/mcpClient';
import { Button } from '../../shared/ui/Button';
import { useT } from '../../shared/i18n';

export interface AgentAccessClient {
  status(): Promise<McpStatus>;
  setEnabled(enabled: boolean): Promise<McpStatus>;
}

export interface AgentAccessViewProps {
  readonly projectId: string;
  readonly onOpenExcerpts: () => void;
  /** Injected in tests; the desktop client otherwise. */
  readonly client?: AgentAccessClient;
}

const desktopClient: AgentAccessClient = {
  status: () => import('../../platforms/desktop/mcpClient').then((m) => m.mcpClient.status()),
  setEnabled: (enabled) => import('../../platforms/desktop/mcpClient').then((m) => m.mcpClient.setEnabled(enabled)),
};

function quoteArg(path: string): string {
  return /[\s"]/.test(path) ? `"${path.replace(/"/g, '\\"')}"` : path;
}

function useAccessVersion(): number {
  const [v, setV] = React.useState(0);
  React.useEffect(() => subscribeAgentAccess(() => setV((x) => x + 1)), []);
  return v;
}

export function AgentAccessView(props: AgentAccessViewProps): React.ReactElement {
  const t = useT();
  const client = props.client ?? desktopClient;
  const { repository } = useResearchDeps();
  const [status, setStatus] = React.useState<McpStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const userId = useCurrentUserId();
  const [pending, setPending] = React.useState({ excerpts: 0, points: 0 });
  const [points, setPoints] = React.useState<readonly PointProposal[]>([]);
  const [deciding, setDeciding] = React.useState<string | null>(null);
  const [decideError, setDecideError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<string | null>(null);
  useAccessVersion();
  const shared = isProjectShared(props.projectId);
  const activity = recentActivity(props.projectId).slice(0, 10);

  React.useEffect(() => {
    void client.status().then(setStatus).catch(() => setStatus(null));
  }, [client]);

  React.useEffect(() => {
    let cancelled = false;
    const refresh = (): void => {
      void pendingProposals(repository, props.projectId).then((p) => !cancelled && setPending(p));
      void listPointProposals(repository, props.projectId).then((p) => !cancelled && setPoints(p));
    };
    refresh();
    const off = repository.subscribe(refresh);
    return () => {
      cancelled = true;
      off();
    };
  }, [repository, props.projectId]);

  const decide = (proposal: PointProposal, decision: 'applied' | 'rejected'): void => {
    setDeciding(proposal.draft.draftId);
    setDecideError(null);
    void decideDraft(repository, { message: proposal.message, draftId: proposal.draft.draftId, decision }, { userId })
      .catch((err: unknown) => setDecideError(errorText(err, t('agents.decideFailed'))))
      .finally(() => setDeciding(null));
  };

  const toggle = (enabled: boolean): void => {
    setBusy(true);
    void client
      .setEnabled(enabled)
      .then(setStatus)
      .finally(() => setBusy(false));
  };

  const copy = (label: string, text: string): void => {
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(label))
      .catch(() => setCopied(null));
  };

  const command = status?.command ?? null;
  const desktopConfig = command
    ? JSON.stringify({ mcpServers: { studykit: { command, args: ['--mcp-stdio'] } } }, null, 2)
    : '';
  const codeCommand = command ? `claude mcp add studykit -- ${quoteArg(command)} --mcp-stdio` : '';
  const on = Boolean(status?.enabled);

  return (
    <div className="provenance agents" data-testid="agent-access">
      <header className="provenance-header">
        <p className="provenance-kicker">{t('agents.kicker')}</p>
        <h1>{t('agents.title')}</h1>
        <p className="provenance-muted">
          {t('agents.lede')}
        </p>
      </header>

      <section className="provenance-section" aria-label={t('agents.access')}>
        <label className="agents-switch">
          <input type="checkbox" checked={on} disabled={busy || status === null} onChange={(e) => toggle(e.target.checked)} data-testid="agents-enabled" />
          {t('agents.allow')}
        </label>
        <p className="provenance-muted" data-testid="agents-status">
          {status === null
            ? t('agents.desktopOnly')
            : status.error
              ? t('agents.notRunning', { error: status.error })
              : status.running
                ? t('agents.on')
                : t('agents.off')}
        </p>
        <label className="agents-switch">
          <input type="checkbox" checked={shared} onChange={(e) => setProjectShared(props.projectId, e.target.checked)} data-testid="agents-project-shared" />
          {t('agents.share')}
        </label>
        <p className="provenance-muted">{t('agents.shareNote')}</p>
      </section>

      {on && command ? (
        <section className="provenance-section" aria-label={t('agents.connectLabel')}>
          <h2>{t('agents.connect')}</h2>
          <p>{t('agents.desktopHow')}</p>
          <pre className="agents-code" data-testid="agents-desktop-config">{desktopConfig}</pre>
          <button type="button" className="provenance-link" onClick={() => copy('desktop', desktopConfig)}>
            {copied === 'desktop' ? t('agents.copied') : t('agents.copy')}
          </button>
          <p>{t('agents.codeHow')}</p>
          <pre className="agents-code" data-testid="agents-code-command">{codeCommand}</pre>
          <button type="button" className="provenance-link" onClick={() => copy('code', codeCommand)}>
            {copied === 'code' ? t('agents.copied') : t('agents.copy')}
          </button>
          <p className="provenance-muted">{t('agents.mustBeOpen')}</p>
        </section>
      ) : null}

      <section className="provenance-section" aria-label={t('agents.rulesLabel')}>
        <h2>{t('agents.rules')}</h2>
        <ul className="agents-rules">
          <li>{t('agents.rule.read')}</li>
          <li>{t('agents.rule.excerpt')}</li>
          <li>{t('agents.rule.point')}</li>
          <li>{t('agents.rule.nothing')}</li>
        </ul>
      </section>

      <section className="provenance-section" aria-label={t('agents.waiting')}>
        <h2>{t('agents.waiting')}</h2>
        {pending.excerpts + pending.points === 0 ? (
          <p className="provenance-muted" data-testid="agents-pending">{t('agents.none')}</p>
        ) : (
          <div className="agents-pending" data-testid="agents-pending">
            {points.length > 0 ? (
              <ul className="agents-proposals" data-testid="agents-proposals">
                {points.map((p) => (
                  <li key={p.draft.draftId} className="agents-proposal" data-testid="agents-proposal">
                    <p className="agents-proposal__title">{p.draft.args.title ?? p.draft.summary}</p>
                    {p.message.body ? <p className="agents-proposal__why">{p.message.body}</p> : null}
                    <p className="agents-proposal__from">{t('agents.proposedBy', { name: p.from.replace(/^From /, '') })}</p>
                    <div className="agents-proposal__actions">
                      <Button size="sm" disabled={deciding !== null} onClick={() => decide(p, 'applied')} data-testid="agents-proposal-add">
                        {t('agents.addPoint')}
                      </Button>
                      <Button variant="ghost" size="sm" disabled={deciding !== null} onClick={() => decide(p, 'rejected')} data-testid="agents-proposal-drop">
                        {t('agents.dropPoint')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
            {decideError ? <p role="alert" className="provenance-muted">{decideError}</p> : null}
            {pending.excerpts > 0 ? (
              <Button variant="secondary" size="sm" onClick={props.onOpenExcerpts}>
                {t('agents.checkExcerpts', { count: pending.excerpts })}
              </Button>
            ) : null}
          </div>
        )}
      </section>

      {activity.length > 0 ? (
        <section className="provenance-section" aria-label={t('agents.recent')}>
          <h2>{t('agents.recent')}</h2>
          <ul className="agents-activity" data-testid="agents-activity">
            {activity.map((a, i) => (
              <li key={`${a.at}-${i}`}>
                <span>{new Date(a.at).toLocaleTimeString()}</span> {a.agent}: {a.tool.replace(/_/g, ' ')}
                {a.ok ? '' : ` — ${a.detail ? t('agents.refusedWhy', { detail: a.detail }) : t('agents.refused')}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
