/**
 * v0.6 S1 — files from the computer become a project's sources (a
 * course's slides): dropped on the board, or chosen with "Choose files".
 * Only PDFs can be read; anything else is counted as not added.
 */

import type { ResearchRepository } from './researchRepository';
import type { SourceAssetBridge } from '../assets/sourceAssetBridge';
import { importAcquiredPdf, importLocalPdf } from './importLocalPdf';

export interface ImportedSources {
  readonly sourceIds: readonly string[];
  readonly failed: number;
}

/** Bring files in, one by one; a file that cannot be read does not stop the others. */
export async function importFilesAsSources(
  repository: ResearchRepository,
  input: { readonly projectId: string; readonly files: readonly File[] },
): Promise<ImportedSources> {
  const sourceIds: string[] = [];
  let failed = 0;
  for (const file of input.files) {
    try {
      sourceIds.push((await importLocalPdf(repository, { projectId: input.projectId, file })).work.id);
    } catch {
      failed += 1;
    }
  }
  return { sourceIds, failed };
}

/** Desktop: the system's file chooser copies the PDF into the workspace first. */
export async function chooseSourceFile(
  repository: ResearchRepository,
  bridge: SourceAssetBridge,
  projectId: string,
): Promise<ImportedSources> {
  const acquired = await bridge.choosePdf();
  if (!acquired) return { sourceIds: [], failed: 0 };
  try {
    return { sourceIds: [(await importAcquiredPdf(repository, { projectId, acquired })).work.id], failed: 0 };
  } catch {
    await bridge.discard(acquired.assetId).catch(() => undefined);
    return { sourceIds: [], failed: 1 };
  }
}

/** Web: the browser's file chooser, several PDFs at once. Cancelling gives no files. */
export function pickPdfFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.multiple = true;
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}
