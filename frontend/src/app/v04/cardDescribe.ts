/**
 * What each card on a board is, in words, for the AI: the conversation
 * (`ConversationAside`) and the board status (`BoardStatusWiring`) read
 * the board the same way.
 */

import React from 'react';
import type { CanvasObjectRef } from '../../domain/canvas';
import { readText } from '../../domain/text';
import type { BoardState } from '../../repositories/board';
import type { CardDescription } from '../../features/conversation/ConversationPanel';
import { useT } from '../../shared/i18n';
import type { useBoardResearchContent } from './boardResearchContent';

type Content = ReturnType<typeof useBoardResearchContent>;

export function useCardDescribe(state: BoardState | null, content: Content): (ref: CanvasObjectRef) => CardDescription | null {
  const t = useT();
  return React.useCallback(
    (ref: CanvasObjectRef): CardDescription | null => {
      if (ref.kind === 'free') {
        const card = state?.freeCards.find((c) => c.id === ref.id);
        if (!card) return null;
        const text = readText(card.text);
        return { label: text.split('\n')[0]?.slice(0, 80) || t('conversation.card.free'), text: `Card: ${text}` };
      }
      if (ref.kind === 'disagreement') {
        const d = content.disagreementsById?.get(ref.id);
        if (!d) return null;
        const views = d.positions.map((p) => `- ${p.holder ? `${p.holder}: ` : ''}${p.stance}`).join('\n');
        return { label: d.question.slice(0, 80), text: `Disagreement (${d.status}): ${d.question}${views ? `\n${views}` : ''}${d.outcome ? `\nOutcome: ${d.outcome.summary}` : ''}` };
      }
      if (ref.kind === 'decision') {
        const decision = state?.decisions.find((d) => d.id === ref.id);
        if (!decision) return null;
        const text = readText(decision.statement);
        return { label: text.slice(0, 80), text: `Decision (${decision.status}): ${text}` };
      }
      switch (ref.objectKind) {
        case 'claim': {
          const point = content.pointsById.get(ref.id);
          return point ? { label: point.title, text: `Point: ${point.title}${point.body ? `\n${point.body}` : ''}` } : null;
        }
        case 'evidence': {
          const excerpt = content.excerptsById.get(ref.id);
          if (!excerpt) return null;
          const source = content.sourcesById.get(excerpt.workId);
          const where = [source?.title, excerpt.page ? `p. ${excerpt.page}` : null].filter(Boolean).join(', ');
          return {
            label: excerpt.quote.slice(0, 80),
            text: `Excerpt${where ? ` (${where})` : ''}: “${excerpt.quote}”${excerpt.note ? `\nReader's note: ${excerpt.note}` : ''}`,
          };
        }
        case 'source': {
          const source = content.sourcesById.get(ref.id);
          return source
            ? { label: source.title, text: `Source: ${source.title}${source.authors.length ? ` — ${source.authors.join(', ')}` : ''}${source.year ? ` (${source.year})` : ''}` }
            : null;
        }
        default:
          return null;
      }
    },
    [state, content, t],
  );
}
