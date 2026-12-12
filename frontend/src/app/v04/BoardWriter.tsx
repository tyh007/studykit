/**
 * v0.6 W4: a piece of writing opened in its board card, with the people
 * writing it (plan §7.6). Loaded when the first writing card opens.
 *
 * Joins the writer (`features/writing`) to what only the app knows: the
 * socket (who holds which paragraph, who is typing), the caller's role,
 * the members' names, the paragraphs kept aside by sync, and the board
 * (a section given to someone becomes their to-do card).
 */

import React from 'react';
import { DraftWriter } from '../../features/writing/DraftWriter';
import type { WritingCollab } from '../../features/writing/collab';
import type { CardWriterProps } from '../../features/board/content';
import { ProvenanceReportView } from '../../features/research/ProvenanceReportView';
import { useWritingCollab } from './writingCollab';

export interface BoardWriterProps extends CardWriterProps {
  readonly projectId: string;
  readonly userId: string;
  /** The caller's role when the project is shared; null or absent when it is not. */
  readonly role?: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly onOpenFull?: () => void;
  readonly onOwnerSet?: WritingCollab['ownerSet'];
}

export default function BoardWriter(props: BoardWriterProps): React.ReactElement {
  const collab = useWritingCollab({
    projectId: props.projectId,
    userId: props.userId,
    names: props.names,
    ...(props.role !== undefined ? { role: props.role } : {}),
    ...(props.onOwnerSet ? { onOwnerSet: props.onOwnerSet } : {}),
  });
  const openSource = props.onOpenSource;
  return (
    <DraftWriter
      projectId={props.projectId}
      outputId={props.outputId}
      view={props.view}
      onView={props.onView}
      onClose={props.onClose}
      collab={collab}
      {...(openSource ? { onOpenSource: openSource } : {})}
      {...(props.onOpenFull ? { onOpenFull: props.onOpenFull } : {})}
      report={
        <ProvenanceReportView
          outputId={props.outputId}
          names={props.names}
          onOpenOutput={() => props.onView('write')}
          onOpenSource={({ workId, pageNumber }) => openSource?.(workId, pageNumber)}
        />
      }
    />
  );
}
