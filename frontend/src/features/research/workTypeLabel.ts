/** The label of each type of work (kept apart so the library list need not load the editor). */

import type { WorkType } from '../../domain/research';
import type { MessageKey } from '../../shared/i18n';

const TYPE_LABEL: Record<WorkType, MessageKey> = {
  'journal-article': 'workDetails.type.journal-article',
  book: 'workDetails.type.book',
  'book-chapter': 'workDetails.type.book-chapter',
  'conference-paper': 'workDetails.type.conference-paper',
  thesis: 'workDetails.type.thesis',
  report: 'workDetails.type.report',
  preprint: 'workDetails.type.preprint',
  webpage: 'workDetails.type.webpage',
  dataset: 'workDetails.type.dataset',
  other: 'workDetails.type.other',
};

export function workTypeLabelKey(type: WorkType): MessageKey {
  return TYPE_LABEL[type];
}
