/**
 * StudyKit v0.5 P6 — the provenance report for one piece of writing:
 * the AI use statement, where the text came from, evidence coverage,
 * and every paragraph with the excerpts behind it. Download as Markdown
 * (to attach) or JSON (for tools), or print to PDF.
 */

import React from 'react';
import './provenance.css';
import { useResearchDeps } from './researchContext';
import { loadProvenanceReport, reportToJson, reportToMarkdown, type ProvenanceReport } from '../../application/research/provenanceReport';
import { SENTENCE_SOURCES } from '../../domain/provenance';
import { Button } from '../../shared/ui/Button';
import { useI18n, errorText } from '../../shared/i18n';

export interface ProvenanceReportViewProps {
  readonly outputId: string;
  readonly onOpenOutput: () => void;
  readonly onOpenSource: (input: { workId: string; pageNumber?: number }) => void;
  /**
   * v0.6 W4: members' names by user id. When given, each paragraph says
   * who wrote it and, if someone else changed it later, who.
   */
  readonly names?: Readonly<Record<string, string>>;
}

function download(name: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const fileBase = (title: string): string => `${title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'writing'}-provenance`;

export function ProvenanceReportView(props: ProvenanceReportViewProps): React.ReactElement {
  const { t, locale } = useI18n();
  // The statement and the export are written in the interface language.
  const language = locale.startsWith('zh') ? 'zh' : 'en';
  const { repository } = useResearchDeps();
  const [report, setReport] = React.useState<ProvenanceReport | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    const refresh = (): void => {
      void loadProvenanceReport(repository, props.outputId, undefined, language)
        .then((r) => !cancelled && setReport(r))
        .catch((e: unknown) => !cancelled && setError(errorText(e, t('prov.failed'))));
    };
    refresh();
    const off = repository.subscribe(refresh);
    return () => {
      cancelled = true;
      off();
    };
  }, [repository, props.outputId, language]);

  if (error) return <p className="provenance-muted" role="alert">{error}</p>;
  if (!report) return <p className="provenance-muted">{t('prov.building')}</p>;
  const { coverage } = report;
  const pct = (n: number): number => (coverage.sentences ? Math.round((n / coverage.sentences) * 100) : 0);

  return (
    <div className="provenance" data-testid="provenance-report">
      <header className="provenance-header">
        <p className="provenance-kicker">{t('output.report')}</p>
        <h1>{report.title}</h1>
        <p className="provenance-muted">
          {t('prov.lede')}
        </p>
        <div className="provenance-actions">
          <Button variant="primary" size="sm" onClick={() => download(`${fileBase(report.title)}.md`, reportToMarkdown(report), 'text/markdown')} data-testid="provenance-download-md">
            {t('prov.downloadMd')}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => download(`${fileBase(report.title)}.json`, reportToJson(report), 'application/json')} data-testid="provenance-download-json">
            {t('prov.downloadJson')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => window.print()}>
            {t('prov.print')}
          </Button>
          <Button variant="ghost" size="sm" onClick={props.onOpenOutput}>
            {t('prov.back')}
          </Button>
        </div>
      </header>

      <section className="provenance-section" aria-label={t('prov.aiStatement')}>
        <h2>{t('prov.aiStatement')}</h2>
        <p data-testid="provenance-ai-statement">{report.aiStatement}</p>
        <button
          type="button"
          className="provenance-link"
          onClick={() =>
            void navigator.clipboard
              .writeText(report.aiStatement)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? t('agents.copied') : t('prov.copy')}
        </button>
      </section>

      <section className="provenance-section provenance-summary" aria-label={t('prov.summary')}>
        <div>
          <h2>{t('prov.bySource')}</h2>
          <ul className="provenance-legend" data-testid="provenance-by-source">
            {SENTENCE_SOURCES.filter((k) => report.bySource[k] > 0).map((k) => (
              <li key={k}>
                <span className={`provenance-dot provenance-dot--${k}`} aria-hidden="true" />
                {t(`prov.source.${k}`)}{t('task.colon')}<strong>{report.bySource[k]}</strong>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2>{t('prov.coverage')}</h2>
          <p data-testid="provenance-coverage">
            {t('prov.coverageLine', { backed: coverage.backed, total: coverage.sentences, pct: pct(coverage.backed) })}
          </p>
          {coverage.contested + coverage.unbacked + coverage.broken > 0 ? (
            <p className="provenance-muted">
              {[
                coverage.contested ? t('prov.contested', { count: coverage.contested }) : '',
                coverage.unbacked ? t('prov.unbacked', { count: coverage.unbacked }) : '',
                coverage.broken ? t('prov.broken', { count: coverage.broken }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
        </div>
      </section>

      <section className="provenance-section" aria-label={t('prov.paragraphs')}>
        <h2>{t('prov.paragraphs')}</h2>
        <ol className="provenance-sentences">
          {report.sentences.map((s) => (
            <li key={s.statementId} className={`provenance-sentence provenance-sentence--${s.source}`} data-testid="provenance-sentence">
              {s.section ? <p className="provenance-kicker">{s.section}</p> : null}
              <p className="provenance-text">{s.text}</p>
              <p className="provenance-meta" data-testid="provenance-sentence-source">
                <span className={`provenance-dot provenance-dot--${s.source}`} aria-hidden="true" />
                {t(`prov.source.${s.source}`)}
                {s.ai ? ` · ${s.ai.model ? `${s.ai.provider} (${s.ai.model})` : s.ai.provider}` : ''}
                {s.source === 'ai-edited' && s.aiWordsKept !== undefined ? ` · ${t('prov.kept', { pct: Math.round(s.aiWordsKept * 100) })}` : ''}
                {s.pointFromAi ? ` · ${t('prov.pointFromAi')}` : ''}
              </p>
              {props.names && (s.writtenBy || s.lastEditedBy) ? (
                <p className="provenance-meta" data-testid="provenance-sentence-people">
                  {s.writtenBy ? t('prov.writtenBy', { name: props.names[s.writtenBy] ?? t('prov.member') }) : ''}
                  {s.lastEditedBy && s.lastEditedBy !== s.writtenBy
                    ? `${s.writtenBy ? ' · ' : ''}${t('prov.lastChanged', { name: props.names[s.lastEditedBy] ?? t('prov.member') })}`
                    : ''}
                </p>
              ) : null}
              {s.excerpts.length > 0 ? (
                <ul className="provenance-excerpts">
                  {s.excerpts.map((e) => (
                    <li key={e.evidenceId}>
                      <button
                        type="button"
                        className="provenance-excerpt"
                        onClick={() => props.onOpenSource({ workId: e.source.workId, ...(e.pageNumber ? { pageNumber: e.pageNumber } : {}) })}
                      >
                        <span>
                          “{e.quote}”{e.relation === 'contradicts' ? ` ${t('prov.against')}` : e.relation === 'qualifies' ? ` ${t('prov.limits')}` : ''}
                        </span>
                        <span className="provenance-muted">
                          {e.source.title}
                          {e.pageNumber ? t('arg.page', { page: e.pageNumber }) : ''}
                          {e.checked ? '' : ` · ${t('prov.notChecked')}`}
                          {e.suggestedByAi ? ` · ${t('prov.aiProposed')}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="provenance-gap">{t('prov.gap')}</p>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
