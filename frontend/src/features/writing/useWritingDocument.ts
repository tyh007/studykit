/**
 * One piece of writing and what its paragraphs cite, kept current from
 * the research repository (local edits and other members' alike).
 */

import React from 'react';
import type { ResearchRepository } from '../../application/research/researchRepository';
import type { StatementCitation } from '../../domain/citation';
import type { OutputDocument, OutputSection, OutputStatement, StatementSupport } from '../../domain/output';
import type { Evidence, Work } from '../../domain/research';

export interface WritingDocument {
  readonly output: OutputDocument;
  readonly sections: readonly OutputSection[];
  readonly statements: readonly OutputStatement[];
  readonly supports: readonly StatementSupport[];
  readonly citations: readonly StatementCitation[];
  readonly evidence: readonly Evidence[];
  readonly works: readonly Work[];
}

export type WritingLoad = { readonly status: 'loading' } | { readonly status: 'missing' } | { readonly status: 'ready'; readonly doc: WritingDocument };

export function useWritingDocument(repository: ResearchRepository, projectId: string, outputId: string): WritingLoad {
  const [load, setLoad] = React.useState<WritingLoad>({ status: 'loading' });
  React.useEffect(() => {
    let live = true;
    let reading = false;
    let again = false;
    const refresh = async (): Promise<void> => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          const [output, sections, statements, supports, citations, evidence, works] = await Promise.all([
            repository.getOutput(outputId),
            repository.listOutputSections({ outputId }),
            repository.listOutputStatements({ outputId }),
            repository.listStatementSupports({ outputId }),
            repository.listStatementCitations({ outputId }),
            repository.listEvidence({ projectId }),
            repository.listWorks({ projectId }),
          ]);
          if (!live) return;
          setLoad(output ? { status: 'ready', doc: { output, sections, statements, supports, citations, evidence, works } } : { status: 'missing' });
        } while (again && live);
      } catch {
        if (live) setLoad((prev) => (prev.status === 'loading' ? { status: 'missing' } : prev));
      } finally {
        reading = false;
      }
    };
    void refresh();
    const off = repository.subscribe(() => void refresh());
    return () => {
      live = false;
      off();
    };
  }, [repository, projectId, outputId]);
  return load;
}
