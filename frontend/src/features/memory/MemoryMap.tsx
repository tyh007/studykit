/**
 * The memory map (memory report §4.1, drawn): how memory moves — from what
 * was said and written, through "staged", into long-term memory and
 * skills, and away — and the long-term memories themselves, gathered by
 * topic. A dot's size is how often it was given to the AI; the fainter it
 * is, the longer since it was used (the ranking's decay, made visible).
 * Solid: written or confirmed by a person; dashed: the tidy-up's.
 *
 * Only describes. Changing a memory happens in the list, one click away.
 */

import React from 'react';
import { activation, isLongUnused, isStale } from '../../application/memory/retrieval';
import type { MemoryUse, MemoryUseMap } from '../../application/memory/memoryUse';
import { changeFor, tidyReadout } from '../../application/memory/feedbackGate';
import { PINNED_LIMIT, standingOf, type MemoryItem, type SourceLink, type TidyRun } from '../../domain/conversation';
import { readText } from '../../domain/text';
import { useI18n, type MessageKey } from '../../shared/i18n';

export const SOURCE_LABEL: Record<SourceLink['type'], MessageKey> = {
  answer: 'memory.source.answer',
  message: 'memory.source.message',
  decision: 'memory.source.decision',
  excerpt: 'memory.source.excerpt',
  card: 'memory.source.card',
};

export interface MemoryMapProps {
  readonly memories: readonly MemoryItem[];
  readonly runs: readonly TidyRun[];
  readonly cap: number;
  readonly use: MemoryUseMap;
  /** Skills in the same place, if known. */
  readonly skillCount?: number;
  readonly onOpenSkills?: () => void;
  readonly onOpenSource: (source: SourceLink) => void;
  /** Show this memory in the list, to change it. */
  readonly onShowInList: (memoryId: string | null) => void;
  readonly empty: string;
  /** The project the page is about, to say when a source is elsewhere. */
  readonly projectId: string;
}

const DEFAULT_WIDTH = 520;
const GAP = 18;
const LABEL = 22;

interface Dot {
  readonly memory: MemoryItem;
  readonly r: number;
  readonly x: number;
  readonly y: number;
  readonly opacity: number;
  readonly unused: boolean;
}

interface Cluster {
  readonly topic: string | null;
  readonly cx: number;
  readonly cy: number;
  readonly R: number;
  readonly dots: readonly Dot[];
}

function dotRadius(use: MemoryUse | undefined): number {
  const shown = use?.uses.length ?? 0;
  return 9 + Math.min(11, 2.4 * Math.sqrt(shown + 2 * (use?.cited ?? 0)));
}

/** Fainter the longer since it was used; never quite gone. */
function dotOpacity(memory: MemoryItem, use: MemoryUse | undefined, now: number): number {
  if (memory.status === 'draft') return 0.9;
  if (memory.pinned) return 1;
  const a = activation(memory, use, now);
  return Math.max(0.28, Math.min(1, (a + 3) / 3.5));
}

/** Topics as circles, packed in rows; the dots in each laid out as a sunflower. */
export function layoutMap(memories: readonly MemoryItem[], use: MemoryUseMap, now: number, width = DEFAULT_WIDTH): { clusters: Cluster[]; height: number } {
  const byTopic = new Map<string | null, MemoryItem[]>();
  for (const m of memories) {
    const key = m.topic?.trim() || null;
    const list = byTopic.get(key) ?? [];
    list.push(m);
    byTopic.set(key, list);
  }
  const groups = [...byTopic.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] ?? '￿').localeCompare(b[0] ?? '￿'));
  const clusters: Cluster[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const [topic, list] of groups) {
    const ordered = [...list].sort((a, b) => dotRadius(use.get(b.id)) - dotRadius(use.get(a.id)) || a.createdAt.localeCompare(b.createdAt));
    const radii = ordered.map((m) => dotRadius(use.get(m.id)));
    const maxR = Math.max(...radii);
    const step = maxR * 1.25 + 3;
    const R = Math.max(50, step * Math.sqrt(ordered.length) + maxR + 10);
    const size = 2 * R;
    if (x > 0 && x + size > width) {
      x = 0;
      y += rowHeight + GAP;
      rowHeight = 0;
    }
    const cx = x + R;
    const cy = y + LABEL + R;
    const dots = ordered.map((memory, i) => {
      const angle = i * 2.39996;
      const dist = ordered.length === 1 ? 0 : step * Math.sqrt(i + 0.5);
      const u = use.get(memory.id);
      return {
        memory,
        r: radii[i]!,
        x: cx + dist * Math.cos(angle),
        y: cy + dist * Math.sin(angle),
        opacity: dotOpacity(memory, u, now),
        unused: memory.status === 'active' && isLongUnused(memory, u, now),
      };
    });
    clusters.push({ topic, cx, cy, R, dots });
    x += size + GAP;
    rowHeight = Math.max(rowHeight, size + LABEL);
  }
  return { clusters, height: y + rowHeight };
}

function short(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function MemoryMap(props: MemoryMapProps): React.ReactElement {
  const { t, format } = useI18n();
  const [selected, setSelected] = React.useState<string | null>(null);
  const now = Date.now();
  const onMap = props.memories.filter((m) => m.status !== 'retired');
  // Laid out at the drawing's real width, so dots and names keep their size.
  const canvas = React.useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = React.useState(DEFAULT_WIDTH);
  React.useEffect(() => {
    const el = canvas.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onMap.length > 0]);
  const { clusters, height } = layoutMap(onMap, props.use, now, width);
  const active = props.memories.filter((m) => m.status === 'active');
  const staged = props.memories.filter((m) => m.status === 'draft').length;
  const anchors = active.filter((m) => standingOf(m) === 'anchor').length;
  const retired = props.memories.filter((m) => m.status === 'retired').length;
  const unused = active.filter((m) => isLongUnused(m, props.use.get(m.id), now)).length;
  const pinned = active.filter((m) => m.pinned).length;
  const sources = new Set(props.memories.flatMap((m) => m.sources.map((s) => `${s.type}:${s.id}`))).size;
  const readout = tidyReadout(props.memories, props.runs);
  const chosen = props.memories.find((m) => m.id === selected) ?? null;

  const layers: { id: string; title: MessageKey; detail: string; onClick?: () => void }[] = [
    { id: 'sources', title: 'memory.map.layer.sources', detail: t('memory.map.sources', { count: sources }) },
    { id: 'staged', title: 'memory.map.layer.staged', detail: t('memory.map.staged', { count: staged }) },
    {
      id: 'long',
      title: 'memory.map.layer.long',
      detail: t('memory.map.long', { anchors, organized: active.length - anchors, count: active.length, cap: props.cap }),
    },
    ...(props.skillCount !== undefined
      ? [{ id: 'skills', title: 'memory.map.layer.skills' as MessageKey, detail: t('memory.map.skills', { count: props.skillCount }), ...(props.onOpenSkills ? { onClick: props.onOpenSkills } : {}) }]
      : []),
    { id: 'away', title: 'memory.map.layer.away', detail: t('memory.map.away', { retired, unused }), onClick: () => props.onShowInList(null) },
  ];

  return (
    <div className="memory-map" data-testid="memory-map">
      <ol className="memory-map__flow" aria-label={t('memory.map.flow')}>
        {layers.map((layer) => (
          <li key={layer.id} className={`memory-map__layer is-${layer.id}`} data-testid={`memory-map-layer-${layer.id}`}>
            {layer.onClick ? (
              <button type="button" className="memory-map__layer-button" onClick={layer.onClick}>
                <strong>{t(layer.title)}</strong>
                <span>{layer.detail}</span>
              </button>
            ) : (
              <>
                <strong>{t(layer.title)}</strong>
                <span>{layer.detail}</span>
              </>
            )}
          </li>
        ))}
      </ol>
      <p className="memory-map__readout" data-testid="memory-map-readout">
        {readout.last
          ? t('memory.map.lastTidy', { date: format.date(readout.last.createdAt), added: readout.added, merged: readout.merged, retired: readout.retired })
          : t('memory.map.neverTidied')}
        {' · '}
        {t('memory.map.pinned', { count: pinned, limit: PINNED_LIMIT })}
      </p>

      {onMap.length === 0 ? (
        <p className="memory-group__empty">{props.empty}</p>
      ) : (
        <div className="memory-map__body">
          <div className="memory-map__canvas" ref={canvas}>
            <svg width={width} height={Math.max(height, 120)} viewBox={`0 0 ${width} ${Math.max(height, 120)}`} className="memory-map__svg" role="group" aria-label={t('memory.map.label')}>
              {clusters.map((c) => (
                <g key={c.topic ?? '\u0000'}>
                  <circle className="memory-map__topic" cx={c.cx} cy={c.cy} r={c.R} />
                  <text className="memory-map__topic-name" x={c.cx} y={c.cy - c.R - 6} textAnchor="middle">
                    {short(c.topic ?? t('memory.map.noTopic'), Math.max(6, Math.floor(c.R / 7)))}
                  </text>
                  {c.dots.map((d) => {
                    const m = d.memory;
                    const kind = m.status === 'draft' ? 'staged' : standingOf(m) === 'organized' ? 'organized' : 'anchor';
                    const text = readText(m.content);
                    const choose = () => setSelected((s) => (s === m.id ? null : m.id));
                    return (
                      <g
                        key={m.id}
                        className={`memory-map__dot is-${kind}${selected === m.id ? ' is-selected' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selected === m.id}
                        aria-label={text}
                        onClick={choose}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            choose();
                          }
                        }}
                        data-testid="memory-map-dot"
                        data-memory-id={m.id}
                        data-kind={kind}
                      >
                        <title>{text}</title>
                        {m.pinned && <circle className="memory-map__pin" cx={d.x} cy={d.y} r={d.r + 3.5} />}
                        <circle cx={d.x} cy={d.y} r={d.r} style={{ opacity: d.opacity }} />
                      </g>
                    );
                  })}
                </g>
              ))}
            </svg>
            <ul className="memory-map__legend">
              <li><span className="memory-map__key is-anchor" />{t('memory.map.legend.anchor')}</li>
              <li><span className="memory-map__key is-organized" />{t('memory.map.legend.organized')}</li>
              <li><span className="memory-map__key is-staged" />{t('memory.map.legend.staged')}</li>
              <li>{t('memory.map.legend.size')}</li>
            </ul>
          </div>
          <aside className="memory-map__detail" aria-live="polite" data-testid="memory-map-detail">
            {chosen ? <Detail {...props} memory={chosen} /> : <p className="memory-group__hint">{t('memory.map.pick')}</p>}
          </aside>
        </div>
      )}
    </div>
  );
}

function Detail(props: MemoryMapProps & { readonly memory: MemoryItem }): React.ReactElement {
  const { t, format } = useI18n();
  const { memory } = props;
  const now = Date.now();
  const use = props.use.get(memory.id);
  const organized = standingOf(memory) === 'organized';
  const standing =
    memory.status === 'draft'
      ? t(organized ? 'memory.status.staged' : 'memory.status.draft')
      : t(organized ? 'memory.status.organized' : 'memory.map.anchor');
  const mergedFrom = (memory.supersedes ?? [])
    .map((id) => props.memories.find((m) => m.id === id))
    .filter((m): m is MemoryItem => Boolean(m));
  const change = changeFor(props.runs, memory.id);
  const shown = use?.uses.length ?? 0;
  return (
    <div className="memory-map__card">
      <p className="memory-map__text">{readText(memory.content)}</p>
      <p className="memory-map__tags">
        <span>{standing}</span>
        {memory.pinned && <span>{t('memory.pinned')}</span>}
        {memory.status === 'active' && isStale(memory, now) && <span>{t('memory.stale')}</span>}
        {memory.status === 'active' && isLongUnused(memory, use, now) && <span>{t('memory.map.unused')}</span>}
      </p>
      <p className="memory-map__meta">{shown > 0 ? t('memory.map.used', { shown, cited: use?.cited ?? 0 }) : t('memory.map.neverUsed')}</p>
      {memory.sources.length > 0 && (
        <div className="memory-map__part">
          <h4>{t('memory.map.from')}</h4>
          {memory.sources.map((source, i) => (
            <button key={`${source.type}:${source.id}:${i}`} type="button" className="memory-link" onClick={() => props.onOpenSource(source)} data-testid="memory-map-source">
              {t(SOURCE_LABEL[source.type])}
              {source.projectId && source.projectId !== props.projectId ? ` ${t('memory.source.elsewhere')}` : ''}
            </button>
          ))}
        </div>
      )}
      {(change || mergedFrom.length > 0 || (memory.revisions?.length ?? 0) > 0) && (
        <div className="memory-map__part" data-testid="memory-map-history">
          <h4>{t('memory.map.changes')}</h4>
          {change && (
            <p>
              <span className="memory-map__when">{t('memory.map.tidied', { date: format.date(change.run.createdAt) })}</span>{' '}
              {t(`memory.tidy.op.${change.change.op}`)} {(change.change.earlier ?? []).join(' / ') || change.change.text}
            </p>
          )}
          {mergedFrom.length > 0 && (
            <>
              <p>{t('memory.map.mergedFrom', { count: mergedFrom.length })}</p>
              <ul>
                {mergedFrom.map((m) => (
                  <li key={m.id} className="memory-map__old">{readText(m.content)}</li>
                ))}
              </ul>
            </>
          )}
          {(memory.revisions ?? []).map((r, i) => (
            <p key={`${r.at}:${i}`} className="memory-map__old">
              <span className="memory-map__when">{format.date(r.at)}</span> {t('memory.map.wasWorded', { text: readText(r.content) })}
            </p>
          ))}
        </div>
      )}
      <button type="button" className="memory-button" onClick={() => props.onShowInList(memory.id)} data-testid="memory-map-edit">
        {t('memory.map.edit')}
      </button>
    </div>
  );
}
