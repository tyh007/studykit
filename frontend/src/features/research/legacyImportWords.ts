/**
 * What records brought in from the old literature hub are called, in the
 * interface language (used by the import, and when older imports are tidied).
 */

import type { LegacyImportWords } from '../../application/research/importLegacyLiterature';
import type { MessageKey, Translate } from '../../shared/i18n';

const RELATION_KEY: Readonly<Record<string, MessageKey>> = {
  cites: 'legacy.w.rel.cites',
  extends: 'legacy.w.rel.extends',
  contradicts: 'legacy.w.rel.contradicts',
  supports: 'legacy.w.rel.supports',
  related: 'legacy.w.rel.related',
  method: 'legacy.w.rel.method',
  dataset: 'legacy.w.rel.dataset',
};

export function legacyImportWords(t: Translate): LegacyImportWords {
  return {
    importedProject: t('legacy.w.importedProject'),
    notesTitle: t('legacy.w.notesTitle'),
    relationsSection: t('legacy.w.relationsSection'),
    relation: (a, kind, b) => t(RELATION_KEY[kind] ?? 'legacy.w.rel.related', { a, b }),
    fullStop: t('legacy.w.fullStop'),
    summaryType: t('legacy.w.type'),
    summaryField: {
      background: t('legacy.w.background'),
      theory: t('legacy.w.theory'),
      methodology: t('legacy.w.methodology'),
      measures: t('legacy.w.measures'),
      results: t('legacy.w.results'),
      implications: t('legacy.w.implications'),
      limitations: t('legacy.w.limitations'),
    },
    summaryNote: t('legacy.w.summaryNote'),
    highlightNote: t('legacy.w.highlightNote'),
    aiSummariesSection: t('legacy.w.aiSummariesSection'),
  };
}
