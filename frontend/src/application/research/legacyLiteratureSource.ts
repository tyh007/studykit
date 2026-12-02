/**
 * StudyKit v0.5 P7a — reads the old literature hub for the import
 * (ADR-004). Projects and papers come through the data gateway (local
 * or sync workspace); notes, highlights, relations and summary columns
 * and canvases live only on the hub's server, so they are offered in sync
 * workspaces.
 */

import { getDataApi } from '../dataApi';
import { literatureCustomFieldsApi, literaturePapersApi, paperNotesApi, paperRelationsApi } from '../../lib/literature-api';
import { literatureCanvasApi } from '../../lib/literature-canvas-api';
import type { LegacyLiteratureSource } from './importLegacyLiterature';
import type { LegacyReadingListSource } from './importLegacyReadingList';
import { readingListsApi } from '../../lib/literature-api';

export function legacyLiteratureSource(): LegacyLiteratureSource {
  const api = getDataApi();
  const remote = api.supports('literaturePapers.crud');
  return {
    listProjects: () => api.literatureProjects.list(),
    listPapers: (projectId) => api.literaturePapers.list(projectId, 'library'),
    ...(remote
      ? {
          listNotes: (paperId: string) => paperNotesApi.list(paperId),
          listAnnotations: (paperId: string) => literaturePapersApi.listAnnotations(paperId),
          listRelations: (paperId: string) => paperRelationsApi.list(paperId),
          listCustomFields: (projectId: string) => literatureCustomFieldsApi.list(projectId),
          listCanvases: (projectId: string) => literatureCanvasApi.listExisting(projectId),
          getCanvasState: (canvasId: string) => literatureCanvasApi.state(canvasId),
        }
      : {}),
  };
}

/** Reading lists (P7c): on the sync server only; null in a local workspace. */
export function legacyReadingListSource(): LegacyReadingListSource | null {
  const api = getDataApi();
  if (!api.supports('readingLists.crud')) return null;
  return {
    listReadingLists: () => readingListsApi.list(),
    getReadingList: (id) => readingListsApi.get(id),
  };
}
