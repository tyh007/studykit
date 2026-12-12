/**
 * StudyKit v0.4 — `features/research/OutputWorkspace`
 *
 * Evidence-backed Output editor (WP-10 Round 1 + Citation Foundation).
 * The user lands here from a Project Home → Output.
 *
 * Surface scope:
 *
 *   - Header: title (rename use case), status pill
 *     (`outline | draft | final`), `Mark as final`
 *     (visible when ≥ 1 Statement exists), `Delete`,
 *     `Back to project`.
 *   - Left column (~30%): sections list with
 *     keyboard-accessible reorder buttons (up /
 *     down) and an `Add section` button.
 *   - Right column: per-section Statement list with
 *     a textarea, audit badge, supports picker
 *     (accepted Claims + verified Evidence from the
 *     project), and an `AI draft from selected
 *     evidence` affordance.
 *   - Empty state: a freeform textarea. No
 *     Research Question template, no writing
 *     wizard, no red "you must add evidence"
 *     warnings. `unsupported` is an info badge,
 *     not an error.
 *
 * Persistence + lineage:
 *
 *   - All writes flow through the
 *     `ResearchRepository` injected by
 *     `useResearchDeps()` — there is no parallel
 *     store and no direct Dexie / IPC access.
 *   - Audit is recomputed live from the snapshot;
 *     the user sees the badge flip in real time as
 *     they attach / detach supports.
 *   - Clicking an Evidence Pill navigates to the
 *     existing Reader surface; clicking a Claim
 *     Pill navigates to the existing Evidence
 *     surface. The router owns the URL; the
 *     workspace just emits `onJumpToEvidence` /
 *     `onJumpToClaim` callbacks.
 *
 * Citation boundary (UI copy states it):
 *
 *   - Evidence support ≠ citation. Canonical Work
 *     identity and Statement entailment are audited
 *     as separate layers.
 *   - AI text never reaches the canonical store
 *     directly. The `OutputAiDraftPanel` keeps the
 *     draft in the Draft Layer until the user
 *     Accepts; the workspace then writes canonical
 *     Statement + Supports through `acceptOutputDraft`.
 */

import { classifySentence } from '../../domain/provenance';
import './provenance.css';
import React from 'react';
import { useResearchDeps } from './researchContext';
import {
  auditOutput,
  auditLabel,
  auditTone,
  stableSectionOrder,
  stableStatementOrder,
  type OutputDocument,
  type OutputSection,
  type OutputStatement,
  type StatementAudit,
  type StatementAuditState,
  type StatementSupport,
  type SupportRelation,
} from '../../domain/output';
import type { Claim, Evidence } from '../../domain/research';
import type { Work } from '../../domain/research';
import {
  auditCitation,
  type CitationAudit,
  type CitationAuditCheck,
  type StatementCitation,
} from '../../domain/citation';
import {
  addSection,
  addStatement,
  attachSupport,
  createOutput,
  deleteOutput,
  deleteSection,
  deleteStatement,
  removeSupport,
  renameOutput,
  reorderSections,
  reorderStatements,
  setOutputStatus,
  updateStatement,
} from '../../application/output/outputUseCases';
import {
  insertStatementCitation,
  removeStatementCitation,
} from '../../application/output/citationUseCases';
import {
  exportOutputCslJson,
  exportOutputMarkdown,
} from '../../application/output/citationExport';
import {
  exportCitationsBibtex,
  exportCitationsRis,
  formatCitationsWithCsl,
  isChineseStyle,
  type CitationStyle,
  type CitationLanguage,
  CITATION_LANGUAGES,
  CITATION_LANGUAGE_NAMES,
  DEFAULT_CITATION_LANGUAGE,
  type FormattedCitations,
} from '../../application/output/citationFormatting';
import {
  applyCitationVerification,
  CitationApplyError,
  CitationRegistryError,
  type CitationVerificationResult,
  type CitationVerificationSource,
  type VerifiableWorkField,
} from '../../application/output/citationVerification';
import { Button } from '../../shared/ui/Button';
import { Pill } from '../../shared/ui/Pill';
import { Surface } from '../../shared/ui/Surface';
import { Input } from '../../shared/ui/Input';
import { OutputAiDraftPanel } from './output/OutputAiDraftPanel';
import { ArrowDownIcon, ArrowUpIcon, BackIcon, CloseIcon } from '../../components/ui/Icons';
import { useT, type Translate, errorText, errorDetail } from '../../shared/i18n';
import { LOCK_RENEW_MS, WritingCollabContext } from '../writing/collab';
import { KeptChoice } from '../writing/KeptChoice';

// ---------------------------------------------------------------------------
// Public surface
// ---------------------------------------------------------------------------

export interface OutputWorkspaceProps {
  readonly projectId: string;
  readonly outputId: string;
  readonly onBackToProject: (projectId: string) => void;
  readonly onJumpToEvidence: (input: { projectId: string; evidenceId: string }) => void;
  readonly onJumpToClaim: (input: { projectId: string; claimId: string }) => void;
  readonly onOpenReader: (input: { projectId: string; workId: string }) => void;
  /** v0.5 P6: open the provenance report for this text. */
  readonly onOpenReport?: () => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function OutputWorkspace(props: OutputWorkspaceProps): React.ReactElement | null {
  const t = useT();
  const deps = useResearchDeps();
  const [output, setOutput] = React.useState<OutputDocument | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [sections, setSections] = React.useState<readonly OutputSection[]>([]);
  const [statements, setStatements] = React.useState<readonly OutputStatement[]>([]);
  const [supports, setSupports] = React.useState<readonly StatementSupport[]>([]);
  const [claims, setClaims] = React.useState<readonly Claim[]>([]);
  const [evidence, setEvidence] = React.useState<readonly Evidence[]>([]);
  const [works, setWorks] = React.useState<readonly Work[]>([]);
  const [citations, setCitations] = React.useState<readonly StatementCitation[]>([]);
  const [saveState, setSaveState] = React.useState<'idle' | 'pending' | 'error'>('idle');
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [citationStyle, setCitationStyle] = React.useState<CitationStyle>('apa');
  // The manuscript's language for citations; independent of the interface language.
  const [citationLanguage, setCitationLanguage] = React.useState<CitationLanguage>(DEFAULT_CITATION_LANGUAGE);
  const [formattedCitations, setFormattedCitations] = React.useState<FormattedCitations | null>(null);

  // Live subscription: refresh on every commit.
  React.useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (!deps.repository) return;
      try {
        const [o, secs, claimsAll, evAll, worksAll, stmtsAll, sups, citationRows] = await Promise.all([
          deps.repository.getOutput(props.outputId),
          deps.repository.listOutputSections({ outputId: props.outputId }),
          deps.repository.listClaims({ projectId: props.projectId }),
          deps.repository.listEvidence({ projectId: props.projectId }),
          deps.repository.listWorks({ projectId: props.projectId }),
          deps.repository.listOutputStatements({ outputId: props.outputId }),
          deps.repository.listStatementSupports({ outputId: props.outputId }),
          deps.repository.listStatementCitations({ outputId: props.outputId }),
        ]);
        if (!active) return;
        setOutput(o);
        setLoaded(true);
        setSections(stableSectionOrder(secs));
        setClaims(claimsAll.filter((c) => c.status === 'canonical'));
        setEvidence(evAll.filter((e) => e.status === 'verified'));
        setWorks(worksAll);
        setStatements(stableStatementOrder(stmtsAll));
        setSupports(sups);
        setCitations(citationRows);
        setSaveState('idle');
        setSaveError(null);
      } catch (err) {
        if (!active) return;
        setSaveState('error');
        setSaveError(errorText(err));
      }
    };
    void refresh();
    const unsub = deps.repository.subscribe(() => {
      void refresh();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [deps.repository, props.outputId, props.projectId]);

  if (!deps.repository) return null;
  if (!loaded) {
    return (
      <div data-testid="output-workspace-loading" style={{ padding: '1rem' }}>
        {t('output.loading')}
      </div>
    );
  }
  if (!output) {
    return (
      <div data-testid="output-workspace-missing" style={{ padding: '1rem' }}>
        {t('output.missing')}
        <Button variant="ghost" size="sm" onClick={() => props.onBackToProject(props.projectId)}>
          {t('src.back')}
        </Button>
      </div>
    );
  }

  const claimLookup = new Map<string, Claim>(claims.map((c) => [c.id, c]));
  const evidenceLookup = new Map<string, Evidence>(evidence.map((e) => [e.id, e]));
  const workLookup = new Map<string, Work>(works.map((work) => [work.id, work]));
  const audit = auditOutput({
    output: { id: output.id, projectId: output.projectId },
    statements,
    supports,
    lookups: {
      claims: claimLookup,
      evidence: evidenceLookup,
    },
  });

  const onRename = async (next: string) => {
    setSaveState('pending');
    try {
      await renameOutput(deps.repository!, { outputId: output.id, title: next });
    } catch (err) {
      setSaveState('error');
      setSaveError(errorText(err));
    }
  };

  const onMarkFinal = async () => {
    setSaveState('pending');
    try {
      await setOutputStatus(deps.repository!, { outputId: output.id, status: 'final' });
    } catch (err) {
      setSaveState('error');
      setSaveError(errorText(err));
    }
  };

  const onDelete = async () => {
    if (!confirm(t('output.confirmDelete'))) {
      return;
    }
    try {
      await deleteOutput(deps.repository!, { outputId: output.id });
      props.onBackToProject(props.projectId);
    } catch (err) {
      setSaveState('error');
      setSaveError(errorText(err));
    }
  };

  const downloadText = (content: string, extension: string, type: string): void => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${output.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'output'}.${extension}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const downloadExport = async (kind: 'markdown' | 'csl-json' | 'bibtex' | 'ris') => {
    try {
      const csl = exportOutputCslJson({ citations, works });
      if (kind === 'markdown') {
        downloadText(exportOutputMarkdown({ output, sections, statements, citations, works }), 'md', 'text/markdown');
      } else if (kind === 'csl-json') {
        downloadText(JSON.stringify(csl, null, 2), 'csl.json', 'application/json');
      } else if (kind === 'bibtex') {
        downloadText(await exportCitationsBibtex(csl), 'bib', 'application/x-bibtex');
      } else {
        downloadText(await exportCitationsRis(csl), 'ris', 'application/x-research-info-systems');
      }
      setSaveState('idle');
      setSaveError(null);
    } catch (err) {
      setSaveState('error');
      setSaveError(errorText(err));
    }
  };

  return (
    <div
      data-testid="output-workspace"
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(220px, 30%) 1fr',
        gap: '0.75rem',
        padding: '0.75rem',
        height: '100%',
      }}
    >
      {/* Header */}
      <Surface
        level="floating"
        glass
        style={{
          gridColumn: '1 / -1',
          padding: '0.75rem 1rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '0.5rem 0.75rem',
        }}
      >
        <Button
          variant="ghost"
          size="sm"
          onClick={() => props.onBackToProject(props.projectId)}
          aria-label={t('src.back')}
        >
          <BackIcon size="sm" /> {t('design.back')}
        </Button>
        {/* The title takes the free width; the buttons wrap below it in a narrow window
            instead of squeezing the title onto several lines (v0.5 alpha walkthrough). */}
        <div style={{ flex: '1 1 16rem', minWidth: '12rem' }}>
          <OutputTitleEditor
            title={output.title}
            status={output.status}
            onRename={onRename}
          />
        </div>
        <Pill tone={output.status === 'final' ? 'success' : 'info'} data-testid="output-status-pill">
          {t(`output.status.${output.status}`)}
        </Pill>
        <Button
          variant="primary"
          size="sm"
          onClick={onMarkFinal}
          disabled={output.status === 'final' || statements.length === 0}
          data-testid="output-mark-final"
        >
          {t('output.markFinal')}
        </Button>
        {props.onOpenReport ? (
          <Button variant="secondary" size="sm" onClick={props.onOpenReport} data-testid="output-open-report">
            {t('output.report')}
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={() => void downloadExport('markdown')} data-testid="output-export-markdown">
          {t('output.export.markdown')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void downloadExport('csl-json')} data-testid="output-export-csl">
          {t('output.export.csl')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void downloadExport('bibtex')} data-testid="output-export-bibtex">{t('output.export.bibtex')}</Button>
        <Button variant="ghost" size="sm" onClick={() => void downloadExport('ris')} data-testid="output-export-ris">{t('output.export.ris')}</Button>
        <select
          value={citationStyle}
          onChange={(event) => {
            const next = event.target.value as CitationStyle;
            setCitationStyle(next);
            // GB/T 7714 is written in Chinese; the language can still be changed afterwards.
            if (isChineseStyle(next)) setCitationLanguage('zh-CN');
          }}
          aria-label={t('output.citeStyle')}
          data-testid="output-citation-style"
        >
          <option value="apa">{t('output.style.apa')}</option>
          <option value="mla">{t('output.style.mla')}</option>
          <option value="chicago-author-date">{t('output.style.chicago')}</option>
          <option value="gb-t-7714-author-date">{t('output.style.gbt')}</option>
          <option value="gb-t-7714-numeric">{t('output.style.gbtNumeric')}</option>
        </select>
        <select
          value={citationLanguage}
          onChange={(event) => setCitationLanguage(event.target.value as CitationLanguage)}
          aria-label={t('output.citeLanguage')}
          data-testid="output-citation-language"
        >
          {CITATION_LANGUAGES.map((lang) => (
            <option key={lang} value={lang} lang={lang}>
              {CITATION_LANGUAGE_NAMES[lang]}
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          size="sm"
          data-testid="output-preview-bibliography"
          onClick={() => {
            setSaveState('pending');
            void formatCitationsWithCsl(exportOutputCslJson({ citations, works }), citationStyle, citationLanguage, citedOrder(sections, statements, citations))
              .then((result) => {
                setFormattedCitations(result);
                setSaveState('idle');
                setSaveError(null);
              })
              .catch((err: unknown) => {
                setSaveState('error');
                setSaveError(errorText(err));
              });
          }}
        >
          {t('output.preview')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onDelete}
          data-testid="output-delete"
          aria-label={t('output.delete')}
        >
          {t('output.deleteShort')}
        </Button>
        <SaveIndicator state={saveState} error={saveError} />
      </Surface>

      {formattedCitations ? (
        <Surface level="sunken" style={{ gridColumn: '1 / -1', padding: '0.75rem' }} data-testid="output-bibliography-preview">
          <strong>{t('output.bibliography', { style: formattedCitations.style })}</strong>{' '}
          <a href="https://citationstyles.org/" target="_blank" rel="noreferrer" style={{ fontSize: '0.8rem' }}>
            {t('output.cslLink')}
          </a>
          <pre style={{ whiteSpace: 'pre-wrap', margin: '0.5rem 0 0' }}>{formattedCitations.bibliography || t('output.noCitations')}</pre>
        </Surface>
      ) : null}

      {/* Sections (left) */}
      <Surface
        level="sunken"
        style={{ padding: '0.75rem', overflow: 'auto' }}
        data-testid="output-sections-column"
      >
        <SectionsPanel
          output={output}
          sections={sections}
          statements={statements}
          onAddSection={async (title) => {
            await addSection(deps.repository!, { outputId: output.id, title });
          }}
          onRenameSection={async (sectionId, title) => {
            const cur = sections.find((s) => s.id === sectionId);
            if (!cur) return;
            await deps.repository!.transact(async (tx) => {
              tx.putOutputSection({ ...cur, title, updatedAt: new Date().toISOString() });
            });
          }}
          onDeleteSection={async (sectionId) => {
            await deleteSection(deps.repository!, { sectionId });
          }}
          onReorderSection={async (sectionIdsInOrder) => {
            await reorderSections(deps.repository!, { outputId: output.id, sectionIdsInOrder });
          }}
        />
      </Surface>

      {/* Statements (right) */}
      <Surface
        level="surface"
        style={{ padding: '0.75rem', overflow: 'auto' }}
        data-testid="output-statements-column"
      >
        <StatementsPanel
          output={output}
          sections={sections}
          statements={statements}
          supports={supports}
          audits={audit.byStatement}
          claims={claims}
          evidence={evidence}
          claimLookup={claimLookup}
          evidenceLookup={evidenceLookup}
          workLookup={workLookup}
          citations={citations}
          projectId={props.projectId}
          onAddStatement={async (sectionId, body) => {
            await addStatement(deps.repository!, { sectionId, body });
          }}
          onUpdateStatement={async (statementId, body) => {
            await updateStatement(deps.repository!, { statementId, body });
          }}
          onDeleteStatement={async (statementId) => {
            await deleteStatement(deps.repository!, { statementId });
          }}
          onReorderStatements={async (sectionId, statementIdsInOrder) => {
            await reorderStatements(deps.repository!, { sectionId, statementIdsInOrder });
          }}
          onAttachSupport={async (statementId, ref, relation) => {
            await attachSupport(deps.repository!, { statementId, ref, relation });
          }}
          onRemoveSupport={async (supportId) => {
            await removeSupport(deps.repository!, { supportId });
          }}
          onInsertCitation={async (statementId, workId) => {
            await insertStatementCitation(deps.repository!, { statementId, workId });
          }}
          onRemoveCitation={async (citationId) => {
            await removeStatementCitation(deps.repository!, citationId);
          }}
          onVerifyCitation={deps.citationVerifier
            ? (work) => deps.citationVerifier!.verify(work)
            : undefined}
          onApplyCitationVerification={async (result, acceptedFields, acceptIntegrity) => {
            await applyCitationVerification(deps.repository!, { result, acceptedFields, acceptIntegrity });
          }}
          onJumpToEvidence={props.onJumpToEvidence}
          onJumpToClaim={props.onJumpToClaim}
          onOpenReader={props.onOpenReader}
          aiDraftSlot={
            <OutputAiDraftPanel
              outputId={output.id}
              sections={sections}
              projectId={props.projectId}
              claims={claims}
              evidence={evidence}
            />
          }
        />
      </Surface>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SaveIndicator(props: { state: 'idle' | 'pending' | 'error'; error: string | null }): React.ReactElement {
  const t = useT();
  if (props.state === 'pending') {
    return <span data-testid="output-save-state">{t('reader.saving')}</span>;
  }
  if (props.state === 'error') {
    return (
      <span data-testid="output-save-state" role="alert">
        <Pill tone="error">{t('output.saveFailed')}</Pill>
        <span style={{ marginLeft: '0.5rem' }}>{props.error ?? t('output.unknownError')}</span>
      </span>
    );
  }
  return <span data-testid="output-save-state" style={{ opacity: 0.6 }}>{t('ph.brief.saved')}</span>;
}

function OutputTitleEditor(props: {
  title: string;
  status: OutputDocument['status'];
  onRename: (next: string) => void | Promise<void>;
}): React.ReactElement {
  const t = useT();
  const [value, setValue] = React.useState(props.title);
  const [editing, setEditing] = React.useState(false);
  React.useEffect(() => setValue(props.title), [props.title]);
  if (editing) {
    return (
      <Input
        size="sm"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={async () => {
          if (value.trim().length > 0 && value !== props.title) {
            await props.onRename(value.trim());
          }
          setEditing(false);
        }}
        onKeyDown={async (e) => {
          if (e.key === 'Enter') {
            if (value.trim().length > 0 && value !== props.title) {
              await props.onRename(value.trim());
            }
            setEditing(false);
          }
          if (e.key === 'Escape') {
            setValue(props.title);
            setEditing(false);
          }
        }}
        aria-label={t('output.titleLabel')}
        data-testid="output-title-input"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      style={{
        background: 'none',
        border: 'none',
        fontWeight: 600,
        fontSize: '1rem',
        cursor: 'text',
        color: 'inherit',
        textAlign: 'left',
        padding: 0,
      }}
      data-testid="output-title"
    >
      {props.title}
    </button>
  );
}

function SectionsPanel(props: {
  output: OutputDocument;
  sections: readonly OutputSection[];
  statements: readonly OutputStatement[];
  onAddSection: (title: string) => Promise<void>;
  onRenameSection: (sectionId: string, title: string) => Promise<void>;
  onDeleteSection: (sectionId: string) => Promise<void>;
  onReorderSection: (sectionIdsInOrder: readonly string[]) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const [draft, setDraft] = React.useState('');
  return (
    <div>
      <header style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <strong>{t('output.sections')}</strong>
        <span style={{ opacity: 0.6 }}>{props.sections.length}</span>
      </header>
      <ul style={{ listStyle: 'none', padding: 0, margin: '0.5rem 0' }} data-testid="output-sections-list">
        {props.sections.map((s, idx) => (
          <li
            key={s.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.25rem 0',
            }}
            data-testid="output-section-row"
            data-section-id={s.id}
          >
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('output.moveUp', { title: s.title })}
              disabled={idx === 0}
              onClick={() => {
                const ordered = [...props.sections];
                const [moved] = ordered.splice(idx, 1);
                ordered.splice(idx - 1, 0, moved!);
                void props.onReorderSection(ordered.map((x) => x.id));
              }}
            >
              <ArrowUpIcon size="sm" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('output.moveDown', { title: s.title })}
              disabled={idx === props.sections.length - 1}
              onClick={() => {
                const ordered = [...props.sections];
                const [moved] = ordered.splice(idx, 1);
                ordered.splice(idx + 1, 0, moved!);
                void props.onReorderSection(ordered.map((x) => x.id));
              }}
            >
              <ArrowDownIcon size="sm" />
            </Button>
            <span style={{ flex: 1 }}>{s.title}</span>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('output.deleteSection', { title: s.title })}
              onClick={() => void props.onDeleteSection(s.id)}
            >
              <CloseIcon size="sm" />
            </Button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (draft.trim().length === 0) return;
          await props.onAddSection(draft.trim());
          setDraft('');
        }}
      >
        <Input
          size="sm"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('output.addSection')}
          aria-label={t('output.newSection')}
          data-testid="output-add-section-input"
        />
        <Button type="submit" size="sm" variant="primary" disabled={draft.trim().length === 0}>
          {t('common.add')}
        </Button>
      </form>
    </div>
  );
}

function StatementsPanel(props: {
  output: OutputDocument;
  sections: readonly OutputSection[];
  statements: readonly OutputStatement[];
  supports: readonly StatementSupport[];
  audits: ReadonlyMap<string, StatementAudit>;
  claims: readonly Claim[];
  evidence: readonly Evidence[];
  claimLookup: Map<string, Claim>;
  evidenceLookup: Map<string, Evidence>;
  workLookup: Map<string, Work>;
  citations: readonly StatementCitation[];
  projectId: string;
  onAddStatement: (sectionId: string, body: string) => Promise<void>;
  onUpdateStatement: (statementId: string, body: string) => Promise<void>;
  onDeleteStatement: (statementId: string) => Promise<void>;
  onReorderStatements: (sectionId: string, statementIdsInOrder: readonly string[]) => Promise<void>;
  onAttachSupport: (
    statementId: string,
    ref: { kind: 'claim' | 'evidence'; id: string },
    relation: SupportRelation,
  ) => Promise<void>;
  onRemoveSupport: (supportId: string) => Promise<void>;
  onInsertCitation: (statementId: string, workId: string) => Promise<void>;
  onRemoveCitation: (citationId: string) => Promise<void>;
  onVerifyCitation?: (work: Work) => Promise<CitationVerificationResult>;
  onApplyCitationVerification: (
    result: CitationVerificationResult,
    acceptedFields: readonly VerifiableWorkField[],
    acceptIntegrity: boolean,
  ) => Promise<void>;
  onJumpToEvidence: (input: { projectId: string; evidenceId: string }) => void;
  onJumpToClaim: (input: { projectId: string; claimId: string }) => void;
  onOpenReader: (input: { projectId: string; workId: string }) => void;
  aiDraftSlot: React.ReactNode;
}): React.ReactElement {
  return (
    <div>
      {props.sections.length === 0 && props.statements.length === 0 && (
        <EmptyState />
      )}
      {props.aiDraftSlot}
      {props.sections.map((section) => {
        const sectionStatements = props.statements.filter((s) => s.sectionId === section.id);
        return (
          <div key={section.id} style={{ marginBottom: '1.25rem' }} data-testid="output-section-block">
            <header>
              <h3 style={{ marginBottom: '0.25rem' }}>{section.title}</h3>
            </header>
            <StatementsForSection
              section={section}
              statements={sectionStatements}
              supports={props.supports}
              audits={props.audits}
              onAdd={(body) => props.onAddStatement(section.id, body)}
              onUpdate={(id, body) => props.onUpdateStatement(id, body)}
              onDelete={(id) => props.onDeleteStatement(id)}
              onReorder={(ids) => props.onReorderStatements(section.id, ids)}
              onAttach={(id, ref, relation) => props.onAttachSupport(id, ref, relation)}
              onRemove={(id) => props.onRemoveSupport(id)}
              claimLookup={props.claimLookup}
              evidenceLookup={props.evidenceLookup}
              workLookup={props.workLookup}
              citations={props.citations}
              onInsertCitation={props.onInsertCitation}
              onRemoveCitation={props.onRemoveCitation}
              onVerifyCitation={props.onVerifyCitation}
              onApplyCitationVerification={props.onApplyCitationVerification}
              projectId={props.projectId}
              onJumpToEvidence={props.onJumpToEvidence}
              onJumpToClaim={props.onJumpToClaim}
              onOpenReader={props.onOpenReader}
            />
          </div>
        );
      })}
    </div>
  );
}

function EmptyState(): React.ReactElement {
  const t = useT();
  return (
    <div
      data-testid="output-empty-state"
      style={{
        padding: '1.5rem',
        border: '1px dashed currentColor',
        borderRadius: '0.5rem',
        marginBottom: '1rem',
        opacity: 0.85,
      }}
    >
      <p style={{ margin: 0 }}>
        {t('output.empty')}
      </p>
      <p style={{ margin: '0.25rem 0 0 0', opacity: 0.6, fontSize: '0.85rem' }}>
        {t('output.emptyHint')}
      </p>
    </div>
  );
}

function StatementsForSection(props: {
  section: OutputSection;
  statements: readonly OutputStatement[];
  supports: readonly StatementSupport[];
  audits: ReadonlyMap<string, StatementAudit>;
  onAdd: (body: string) => Promise<void>;
  onUpdate: (statementId: string, body: string) => Promise<void>;
  onDelete: (statementId: string) => Promise<void>;
  onReorder: (statementIdsInOrder: readonly string[]) => Promise<void>;
  onAttach: (
    statementId: string,
    ref: { kind: 'claim' | 'evidence'; id: string },
    relation: SupportRelation,
  ) => Promise<void>;
  onRemove: (supportId: string) => Promise<void>;
  claimLookup: Map<string, Claim>;
  evidenceLookup: Map<string, Evidence>;
  workLookup: Map<string, Work>;
  citations: readonly StatementCitation[];
  onInsertCitation: (statementId: string, workId: string) => Promise<void>;
  onRemoveCitation: (citationId: string) => Promise<void>;
  onVerifyCitation?: (work: Work) => Promise<CitationVerificationResult>;
  onApplyCitationVerification: (
    result: CitationVerificationResult,
    acceptedFields: readonly VerifiableWorkField[],
    acceptIntegrity: boolean,
  ) => Promise<void>;
  projectId: string;
  onJumpToEvidence: (input: { projectId: string; evidenceId: string }) => void;
  onJumpToClaim: (input: { projectId: string; claimId: string }) => void;
  onOpenReader: (input: { projectId: string; workId: string }) => void;
}): React.ReactElement {
  const t = useT();
  const [draft, setDraft] = React.useState('');
  return (
    <div data-testid="output-statements-list">
      {props.statements.map((stmt, idx) => {
        const audit = props.audits.get(stmt.id);
        const stmtSupports = props.supports.filter((s) => s.statementId === stmt.id);
        return (
          <div
            key={stmt.id}
            style={{
              border: '1px solid currentColor',
              borderRadius: '0.5rem',
              padding: '0.5rem',
              margin: '0.5rem 0',
            }}
            data-testid="output-statement-row"
            data-statement-id={stmt.id}
          >
            <StatementEditor statement={stmt} onUpdate={props.onUpdate} />
            <SourceTag statement={stmt} evidenceLookup={props.evidenceLookup} />
            <StatementControls
              statement={stmt}
              index={idx}
              total={props.statements.length}
              onMoveUp={() => {
                const ordered = [...props.statements];
                const [moved] = ordered.splice(idx, 1);
                ordered.splice(idx - 1, 0, moved!);
                void props.onReorder(ordered.map((x) => x.id));
              }}
              onMoveDown={() => {
                const ordered = [...props.statements];
                const [moved] = ordered.splice(idx, 1);
                ordered.splice(idx + 1, 0, moved!);
                void props.onReorder(ordered.map((x) => x.id));
              }}
              onDelete={() => void props.onDelete(stmt.id)}
            />
            <AuditBadge
              audit={audit}
              onJumpToEvidence={props.onJumpToEvidence}
              onJumpToClaim={props.onJumpToClaim}
              onOpenReader={props.onOpenReader}
              projectId={props.projectId}
              claimLookup={props.claimLookup}
              evidenceLookup={props.evidenceLookup}
            />
            <SupportsRow
              statement={stmt}
              supports={stmtSupports}
              claimLookup={props.claimLookup}
              evidenceLookup={props.evidenceLookup}
              onAttach={(ref, relation) => props.onAttach(stmt.id, ref, relation)}
              onRemove={props.onRemove}
              onJumpToEvidence={props.onJumpToEvidence}
              onJumpToClaim={props.onJumpToClaim}
              onOpenReader={props.onOpenReader}
              projectId={props.projectId}
            />
            <CitationsRow
              statement={stmt}
              citations={props.citations.filter((citation) => citation.statementId === stmt.id)}
              workLookup={props.workLookup}
              evidence={Array.from(props.evidenceLookup.values())}
              supports={stmtSupports}
              onInsert={(workId) => props.onInsertCitation(stmt.id, workId)}
              onRemove={props.onRemoveCitation}
              onVerify={props.onVerifyCitation}
              onApplyVerification={props.onApplyCitationVerification}
              onOpenReader={props.onOpenReader}
              projectId={props.projectId}
            />
          </div>
        );
      })}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (draft.trim().length === 0) return;
          await props.onAdd(draft.trim());
          setDraft('');
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t('output.paragraphPlaceholder')}
          aria-label={t('output.newParagraph')}
          data-testid="output-add-statement-input"
          style={{
            width: '100%',
            minHeight: '4rem',
            padding: '0.5rem',
            borderRadius: '0.5rem',
            border: '1px solid currentColor',
            background: 'transparent',
            color: 'inherit',
            fontFamily: 'inherit',
            fontSize: 'inherit',
          }}
        />
        <Button type="submit" size="sm" variant="primary" disabled={draft.trim().length === 0}>
          {t('output.addParagraph')}
        </Button>
      </form>
    </div>
  );
}

/** v0.5 P6: where this paragraph came from, in plain words. */
function SourceTag(props: { statement: OutputStatement; evidenceLookup: Map<string, Evidence> }): React.ReactElement {
  const t = useT();
  // A word-for-word quote of any checked excerpt counts, linked or not.
  const quotes = Array.from(props.evidenceLookup.values())
    .filter((e) => e.status === 'verified')
    .map((e) => e.exactQuote);
  const source = classifySentence({ body: props.statement.body, origin: props.statement.origin, quotes });
  return (
    <p className="statement-source" data-testid="output-statement-source" data-source={source}>
      <span className={`provenance-dot provenance-dot--${source}`} aria-hidden="true" />
      {t(`prov.source.${source}`)}
    </p>
  );
}

function StatementEditor(props: {
  statement: OutputStatement;
  onUpdate: (statementId: string, body: string) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  // W4: in a shared project, one person changes a paragraph at a time, and
  // a change made at the same time as someone else's waits for a choice.
  const collab = React.useContext(WritingCollabContext);
  const id = props.statement.id;
  const holder = collab.holders.get(id) ?? null;
  const typing = collab.typing.get(id) ?? null;
  const kept = collab.kept.find((k) => k.entityId === id) ?? null;
  const canEdit = collab.canWrite && !holder;
  const [value, setValue] = React.useState(props.statement.body);
  const [saving, setSaving] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const editing = React.useRef(false);
  const lastRenew = React.useRef(0);
  React.useEffect(() => {
    if (!editing.current) setValue(props.statement.body);
  }, [props.statement.body]);
  // Someone else took it: what was typed is kept in the box until they let go.
  React.useEffect(() => {
    if (holder) editing.current = false;
  }, [holder]);
  React.useEffect(
    () => () => {
      if (editing.current) collab.release(id);
    },
    [collab, id],
  );
  const nameOf = (userId: string | undefined | null) => (userId && collab.names[userId]) || t('writing.someone');
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      setProblem(null);
    } catch (error) {
      setProblem(t('writing.failed', { message: errorDetail(error) }));
    }
  };
  return (
    <>
    <textarea
      value={value}
      readOnly={!canEdit}
      onFocus={() => {
        if (!canEdit) return;
        editing.current = true;
        collab.acquire(id);
        lastRenew.current = Date.now();
      }}
      onChange={(e) => {
        setValue(e.target.value);
        collab.typed(id);
        const now = Date.now();
        if (now - lastRenew.current > LOCK_RENEW_MS) {
          lastRenew.current = now;
          collab.renew(id);
        }
      }}
      onBlur={async () => {
        const was = editing.current;
        editing.current = false;
        try {
          if (value.trim().length === 0 || value === props.statement.body) return;
          setSaving(true);
          await attempt(() => props.onUpdate(props.statement.id, value.trim()));
        } finally {
          setSaving(false);
          if (was) collab.release(id);
        }
      }}
      aria-label={t('output.paragraphBody')}
      data-testid="output-statement-body"
      style={{
        width: '100%',
        minHeight: '3.5rem',
        padding: '0.5rem',
        borderRadius: '0.5rem',
        border: '1px solid currentColor',
        background: 'transparent',
        color: 'inherit',
        fontFamily: 'inherit',
        fontSize: 'inherit',
      }}
    >
      {value}
    </textarea>
    {holder && (
      <p className="writer__who is-holding" data-testid="output-statement-holder">
        {typing ? t('writing.paragraph.typing', { name: holder.name }) : t('writing.paragraph.heldBy', { name: holder.name })}
      </p>
    )}
    {problem && (
      <p className="writer__who" role="alert">
        {problem}
      </p>
    )}
    {kept && (
      <KeptChoice kept={kept} holder={holder} collab={collab} nameOf={nameOf} statementId={id} attempt={attempt} />
    )}
    </>
  );
}

function StatementControls(props: {
  statement: OutputStatement;
  index: number;
  total: number;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <div style={{ display: 'flex', gap: '0.25rem', marginTop: '0.25rem' }}>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('output.paragraphUp')}
        disabled={props.index === 0}
        onClick={props.onMoveUp}
        data-testid="output-statement-move-up"
      >
        <ArrowUpIcon size="sm" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('output.paragraphDown')}
        disabled={props.index === props.total - 1}
        onClick={props.onMoveDown}
        data-testid="output-statement-move-down"
      >
        <ArrowDownIcon size="sm" />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('output.paragraphDelete')}
        onClick={props.onDelete}
        data-testid="output-statement-delete"
      >
        {t('output.deleteShort')}
      </Button>
    </div>
  );
}

/** What a support chip says: the excerpt's words and page, or the point's title — never an id. */
function supportLabel(
  t: Translate,
  ref: { kind: string; id: string },
  claimLookup: Map<string, Claim>,
  evidenceLookup: Map<string, Evidence>,
): string {
  if (ref.kind === 'evidence') {
    const ev = evidenceLookup.get(ref.id);
    if (!ev) return t('output.goneExcerpt');
    const quote = ev.exactQuote.trim();
    const short = quote.length > 48 ? `${quote.slice(0, 47)}…` : quote;
    return ev.locator?.pageNumber ? t('output.excerptRefPage', { quote: short, page: ev.locator.pageNumber }) : t('output.excerptRef', { quote: short });
  }
  return claimLookup.get(ref.id)?.title ?? t('output.gonePoint');
}

function AuditBadge(props: {
  audit: StatementAudit | undefined;
  projectId: string;
  onJumpToEvidence: (input: { projectId: string; evidenceId: string }) => void;
  onJumpToClaim: (input: { projectId: string; claimId: string }) => void;
  onOpenReader: (input: { projectId: string; workId: string }) => void;
  claimLookup: Map<string, Claim>;
  evidenceLookup: Map<string, Evidence>;
}): React.ReactElement {
  const t = useT();
  if (!props.audit) return <></>;
  const state: StatementAuditState = props.audit.state;
  const tone = auditTone(state);
  const label = t(`output.audit.${state}`);
  const titleParts: string[] = [];
  for (const reason of props.audit.reasons) {
    if (reason.kind === 'no-supports') {
      titleParts.push(t('output.reason.none'));
    } else if (reason.kind === 'only-contradicts') {
      titleParts.push(t('output.reason.onlyAgainst'));
    } else if (reason.kind === 'broken-ref') {
      const kind = t(reason.ref.kind === 'claim' ? 'output.refKind.claim' : 'output.refKind.evidence');
      titleParts.push(t(reason.problem === 'missing' ? 'output.reason.brokenMissing' : 'output.reason.brokenOtherProject', { kind, id: reason.ref.id }));
    } else if (reason.kind === 'claim-not-accepted') {
      titleParts.push(t('output.reason.pointNotAccepted', { title: props.claimLookup.get(reason.ref.id)?.title ?? t('output.reason.gone') }));
    } else if (reason.kind === 'evidence-not-verified') {
      titleParts.push(t('output.reason.unchecked', { ref: supportLabel(t, reason.ref, props.claimLookup, props.evidenceLookup) }));
    }
  }
  return (
    <div style={{ marginTop: '0.5rem' }} data-testid="output-audit-badge" data-state={state}>
      <Pill tone={tone} title={titleParts.join(t('legacy.sepStrong')) || label}>
        {label}
      </Pill>
      {/* Surface the refs as clickable chips. The
          audit tells the user *why* via the title
          tooltip; the chips give them an entry to
          open the linked object. */}
      <span style={{ display: 'inline-flex', gap: '0.25rem', flexWrap: 'wrap', marginLeft: '0.5rem' }}>
        {props.audit.refs.map((ref) => (
          <button
            key={`${ref.kind}:${ref.id}`}
            type="button"
            onClick={() => {
              if (ref.kind === 'evidence') {
                const ev = props.evidenceLookup.get(ref.id);
                if (ev) {
                  props.onOpenReader({ projectId: props.projectId, workId: ev.workId });
                }
                props.onJumpToEvidence({ projectId: props.projectId, evidenceId: ref.id });
              } else {
                props.onJumpToClaim({ projectId: props.projectId, claimId: ref.id });
              }
            }}
            style={{
              padding: '0 0.5rem',
              borderRadius: '999px',
              border: '1px solid currentColor',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              fontSize: '0.8rem',
            }}
            data-testid={`output-audit-ref-${ref.kind}-${ref.id}`}
          >
            {supportLabel(t, ref, props.claimLookup, props.evidenceLookup)}
          </button>
        ))}
      </span>
    </div>
  );
}

function SupportsRow(props: {
  statement: OutputStatement;
  supports: readonly StatementSupport[];
  claimLookup: Map<string, Claim>;
  evidenceLookup: Map<string, Evidence>;
  onAttach: (
    ref: { kind: 'claim' | 'evidence'; id: string },
    relation: SupportRelation,
  ) => Promise<void>;
  onRemove: (supportId: string) => Promise<void>;
  onJumpToEvidence: (input: { projectId: string; evidenceId: string }) => void;
  onJumpToClaim: (input: { projectId: string; claimId: string }) => void;
  onOpenReader: (input: { projectId: string; workId: string }) => void;
  projectId: string;
}): React.ReactElement {
  const t = useT();
  return (
    <div style={{ marginTop: '0.5rem' }} data-testid="output-supports-row">
      <span style={{ fontSize: '0.85rem', opacity: 0.7 }}>
        {t('output.supportNote')}
      </span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}>
        {props.supports.map((s) => {
          const ref = s.ref;
          if (ref.kind === 'evidence') {
            const ev = props.evidenceLookup.get(ref.id);
            return (
              <Pill
                key={s.id}
                tone={s.relation === 'contradicts' ? 'warning' : s.relation === 'qualifies' ? 'info' : 'success'}
                data-testid={`output-support-${s.id}`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (ev) props.onOpenReader({ projectId: props.projectId, workId: ev.workId });
                    props.onJumpToEvidence({ projectId: props.projectId, evidenceId: ref.id });
                  }}
                  style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
                >
                  {supportLabel(t, ref, props.claimLookup, props.evidenceLookup)} · {t(`enum.relation.${s.relation}`)}
                </button>
                <Button variant="ghost" size="sm" onClick={() => void props.onRemove(s.id)} aria-label={t('output.removeSupport')}>
                  <CloseIcon size="sm" />
                </Button>
              </Pill>
            );
          }
          return (
            <Pill
              key={s.id}
              tone={s.relation === 'contradicts' ? 'warning' : s.relation === 'qualifies' ? 'info' : 'success'}
              data-testid={`output-support-${s.id}`}
            >
              <button
                type="button"
                onClick={() => props.onJumpToClaim({ projectId: props.projectId, claimId: ref.id })}
                style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
              >
                {supportLabel(t, ref, props.claimLookup, props.evidenceLookup)} · {t(`enum.relation.${s.relation}`)}
              </button>
              <Button variant="ghost" size="sm" onClick={() => void props.onRemove(s.id)} aria-label={t('output.removeSupport')}>
                <CloseIcon size="sm" />
              </Button>
            </Pill>
          );
        })}
      </div>
      <SupportPicker
        claimLookup={props.claimLookup}
        evidenceLookup={props.evidenceLookup}
        onAttach={(ref, relation) => props.onAttach(ref, relation)}
      />
    </div>
  );
}

function CitationsRow(props: {
  statement: OutputStatement;
  citations: readonly StatementCitation[];
  workLookup: Map<string, Work>;
  evidence: readonly Evidence[];
  supports: readonly StatementSupport[];
  onInsert: (workId: string) => Promise<void>;
  onRemove: (citationId: string) => Promise<void>;
  onVerify?: (work: Work) => Promise<CitationVerificationResult>;
  onApplyVerification: (
    result: CitationVerificationResult,
    acceptedFields: readonly VerifiableWorkField[],
    acceptIntegrity: boolean,
  ) => Promise<void>;
  onOpenReader: (input: { projectId: string; workId: string }) => void;
  projectId: string;
}): React.ReactElement {
  const t = useT();
  const [workId, setWorkId] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [verification, setVerification] = React.useState<CitationVerificationResult | null>(null);
  const [verifying, setVerifying] = React.useState(false);
  const [acceptedFields, setAcceptedFields] = React.useState<readonly VerifiableWorkField[]>([]);
  const [acceptIntegrity, setAcceptIntegrity] = React.useState(false);
  const citedWorkIds = new Set(props.citations.map((citation) => citation.workId));
  const audits = props.citations.map((citation) => ({
    citation,
    audit: auditCitation({
      citation,
      statement: props.statement,
      work: props.workLookup.get(citation.workId) ?? null,
      evidence: props.evidence,
      supports: props.supports,
    }),
  }));
  const toneFor = (audit: CitationAudit): 'success' | 'warning' | 'error' =>
    audit.state === 'verified' ? 'success' : audit.state === 'blocked' ? 'error' : 'warning';
  return (
    <div style={{ marginTop: '0.75rem' }} data-testid="output-citations-row">
      <strong style={{ fontSize: '0.85rem' }}>{t('output.citations')}</strong>{' '}
      <span style={{ fontSize: '0.8rem', opacity: 0.7 }}>
        {t('output.citationsNote')}
      </span>
      <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
        {audits.map(({ citation, audit }) => {
          const work = props.workLookup.get(citation.workId);
          return (
            <Pill key={citation.id} tone={toneFor(audit)} data-testid={`output-citation-${citation.id}`}>
              <button
                type="button"
                onClick={() => props.onOpenReader({ projectId: props.projectId, workId: citation.workId })}
                style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer' }}
                title={audit.checks.map((check) => describeCitationCheck(t, check)).join('\n')}
              >
                @{citation.citeKey} · {work?.title ?? t('output.missingWork')} · {t(`output.citeState.${audit.state}`)}
              </button>
              <Button variant="ghost" size="sm" aria-label={t('output.removeCitation')} onClick={() => void props.onRemove(citation.id)}>
                <CloseIcon size="sm" />
              </Button>
              {props.onVerify && work ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={verifying}
                  data-testid={`output-citation-verify-${citation.id}`}
                  onClick={() => {
                    setError(null);
                    setVerifying(true);
                    void props.onVerify!(work)
                      .then((result) => {
                        setVerification(result);
                        setAcceptedFields([]);
                        setAcceptIntegrity(false);
                      })
                      .catch((reason: unknown) => setError(describeCitationError(t, reason)))
                      .finally(() => setVerifying(false));
                  }}
                >
                  {verifying ? t('output.checking') : t('output.verify')}
                </Button>
              ) : null}
            </Pill>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem' }}>
        <select
          value={workId}
          onChange={(event) => setWorkId(event.target.value)}
          aria-label={t('output.pickWorkLabel')}
          data-testid="output-citation-work"
        >
          <option value="">{t('output.pickWork')}</option>
          {Array.from(props.workLookup.values())
            .filter((work) => !citedWorkIds.has(work.id))
            .map((work) => (
              <option key={work.id} value={work.id}>
                {work.title} {work.year ? `(${work.year})` : t('output.noYear')}
              </option>
            ))}
        </select>
        <Button
          variant="ghost"
          size="sm"
          disabled={!workId}
          data-testid="output-citation-insert"
          onClick={() => {
            setError(null);
            void props.onInsert(workId)
              .then(() => setWorkId(''))
              .catch((reason: unknown) => setError(errorText(reason)));
          }}
        >
          {t('output.insert')}
        </Button>
      </div>
      {verification ? (
        <Surface level="sunken" style={{ marginTop: '0.5rem', padding: '0.5rem' }} data-testid="output-citation-verification-preview">
          <strong>{t('output.registry')}</strong>{' '}
          <Pill tone={verification.integrity === 'retracted' ? 'error' : verification.integrity === 'ok' ? 'success' : 'warning'}>
            {t('output.integrity', { state: t(`enum.integrity.${verification.integrity}`) })}
          </Pill>
          <div style={{ fontSize: '0.8rem', opacity: 0.75 }}>
            {verification.sources.map((source) => source.providerId).join(' + ') || t('output.noRegistry')}
          </div>
          {verification.differences.map((difference) => (
            <label key={difference.field} style={{ display: 'block', marginTop: '0.25rem' }}>
              <input
                type="checkbox"
                checked={acceptedFields.includes(difference.field)}
                onChange={(event) => setAcceptedFields((current) => event.target.checked
                  ? [...current, difference.field]
                  : current.filter((field) => field !== difference.field))}
              />{' '}
              {t('output.difference', {
                field: t(`output.field.${difference.field}`),
                current: formatVerificationValue(t, difference.current),
                proposed: formatVerificationValue(t, difference.proposed),
                provider: REGISTRY_NAME[difference.providerId],
              })}
            </label>
          ))}
          <label style={{ display: 'block', marginTop: '0.25rem' }}>
            <input type="checkbox" checked={acceptIntegrity} onChange={(event) => setAcceptIntegrity(event.target.checked)} />{' '}
            {t('output.saveIntegrity', { state: t(`enum.integrity.${verification.integrity}`) })}
          </label>
          {verification.errors.length > 0 ? <p role="status">{t('output.partial', { errors: describeVerificationProblems(t, verification) })}</p> : null}
          <Button
            variant="primary"
            size="sm"
            disabled={acceptedFields.length === 0 && !acceptIntegrity}
            data-testid="output-citation-apply-verification"
            onClick={() => {
              setError(null);
              void props.onApplyVerification(verification, acceptedFields, acceptIntegrity)
                .then(() => setVerification(null))
                .catch((reason: unknown) => setError(describeCitationError(t, reason)));
            }}
          >
            {t('output.apply')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setVerification(null)}>{t('output.keep')}</Button>
        </Surface>
      ) : null}
      {error && <p role="alert" style={{ margin: '0.25rem 0 0' }}>{error}</p>}
    </div>
  );
}

const REGISTRY_NAME: Readonly<Record<CitationVerificationSource['providerId'], string>> = {
  crossref: 'Crossref',
  openalex: 'OpenAlex',
};

function describeCitationCheck(t: Translate, check: CitationAuditCheck): string {
  const message = t(`output.check.${check.code}`, check.code === 'integrity.review'
    ? { state: t(`enum.integrity.${check.integrity ?? 'unknown'}`) }
    : undefined);
  return t('output.checkLine', { layer: t(`output.layer.${check.layer}`), message });
}

/** The registry failures in the reader's language; older results without codes keep their English notes. */
function describeVerificationProblems(t: Translate, result: CitationVerificationResult): string {
  if (!result.problems || result.problems.length === 0) return result.errors.join(' ');
  return result.problems
    .map((problem) => t(`output.problem.${problem.code}`, {
      provider: problem.providerId ? REGISTRY_NAME[problem.providerId] : '',
      status: problem.status ?? '',
    }))
    .join(' ');
}

function describeCitationError(t: Translate, reason: unknown): string {
  if (reason instanceof CitationApplyError) return t(`output.applyProblem.${reason.code}`);
  if (reason instanceof CitationRegistryError) {
    return t(`output.problem.${reason.code}`, { provider: REGISTRY_NAME[reason.providerId], status: reason.status ?? '' });
  }
  return errorText(reason);
}

/**
 * The citation keys in the order the text first cites each work (section
 * by section, paragraph by paragraph), for numeric styles. A work is keyed
 * by its first citation, as the CSL export does.
 */
function citedOrder(
  sections: readonly OutputSection[],
  statements: readonly OutputStatement[],
  citations: readonly StatementCitation[],
): string[] {
  const keyOfWork = new Map<string, string>();
  for (const c of citations) if (!keyOfWork.has(c.workId)) keyOfWork.set(c.workId, c.citeKey);
  const order: string[] = [];
  for (const section of sections) {
    for (const statement of statements.filter((s) => s.sectionId === section.id)) {
      const cited = citations.filter((c) => c.statementId === statement.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const c of cited) order.push(keyOfWork.get(c.workId)!);
    }
  }
  return order;
}

function formatVerificationValue(t: Translate, value: string | number | readonly string[] | undefined): string {
  if (value === undefined) return t('task.depMissing');
  return Array.isArray(value) ? value.join('; ') : String(value);
}

function SupportPicker(props: {
  claimLookup: Map<string, Claim>;
  evidenceLookup: Map<string, Evidence>;
  onAttach: (
    ref: { kind: 'claim' | 'evidence'; id: string },
    relation: SupportRelation,
  ) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const [filter, setFilter] = React.useState('');
  const [refKind, setRefKind] = React.useState<'claim' | 'evidence'>('evidence');
  const [refId, setRefId] = React.useState('');
  const [relation, setRelation] = React.useState<SupportRelation>('supports');

  const claimOptions: Array<{ id: string; claim: Claim }> = [];
  for (const [id, claim] of props.claimLookup) {
    if (!filter || claim.title.toLowerCase().includes(filter.toLowerCase())) {
      claimOptions.push({ id, claim });
    }
  }
  const evidenceOptions: Array<{ id: string; evidence: Evidence }> = [];
  for (const [id, evidence] of props.evidenceLookup) {
    if (!filter || evidence.exactQuote.toLowerCase().includes(filter.toLowerCase())) {
      evidenceOptions.push({ id, evidence });
    }
  }

  return (
    <div style={{ marginTop: '0.5rem' }} data-testid="output-support-picker">
      <Input
        size="sm"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={t('output.filter')}
        aria-label={t('output.filterLabel')}
        data-testid="output-support-filter"
      />
      <select
        value={refKind}
        onChange={(e) => {
          setRefKind(e.target.value as 'claim' | 'evidence');
          setRefId('');
        }}
        aria-label={t('output.refKind')}
        data-testid="output-support-ref-kind"
      >
        <option value="evidence">{t('reader.draft.excerpt')}</option>
        <option value="claim">{t('reader.pp.point')}</option>
      </select>
      <select
        value={refId}
        onChange={(e) => setRefId(e.target.value)}
        aria-label={t('output.refId')}
        data-testid="output-support-ref-id"
      >
        <option value="">{t('output.select')}</option>
        {(refKind === 'evidence' ? evidenceOptions : claimOptions).map((entry) => (
          <option key={entry.id} value={entry.id}>
            {refKind === 'evidence'
              ? (entry as { evidence: Evidence }).evidence.exactQuote.slice(0, 60)
              : (entry as { claim: Claim }).claim.title}
          </option>
        ))}
      </select>
      <select
        value={relation}
        onChange={(e) => setRelation(e.target.value as SupportRelation)}
        aria-label={t('ev.relation')}
        data-testid="output-support-relation"
      >
        <option value="supports">{t('enum.relation.supports')}</option>
        <option value="qualifies">{t('enum.relation.qualifies')}</option>
        <option value="contradicts">{t('enum.relation.contradicts')}</option>
      </select>
      <Button
        variant="primary"
        size="sm"
        disabled={refId.length === 0}
        onClick={() => {
          void props.onAttach({ kind: refKind, id: refId }, relation);
          setRefId('');
        }}
        data-testid="output-support-attach"
      >
        {t('output.attach')}
      </Button>
    </div>
  );
}
