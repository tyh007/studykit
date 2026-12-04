/* ==========================================================================
   StudyKit icons — "Ink & Point" (墨线与点).
   Every drawing lives in `iconData.ts`; this file only wraps it in React.
   Rules: studykit_design_language_cn.md §6. The brand logo is the one
   exception and keeps its own drawing.
   ========================================================================== */

import React, { useId } from 'react';
import { ICONS, type IconName, type IconShape } from './iconData';

export type { IconName } from './iconData';

type IconSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';
export type IconProps = {
  size?: IconSize;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent) => void;
  title?: string;
};

function sizeClass(size: IconSize | undefined): string {
  return size === 'sm' ? 'sk-icon-sm' : size === 'lg' ? 'sk-icon-lg' : size === 'xl' ? 'sk-icon-xl' : size === '2xl' ? 'sk-icon-2xl' : '';
}

function renderShape(shape: IconShape, key: number): React.ReactElement {
  if ('p' in shape) return <path key={key} d={shape.p} />;
  if ('c' in shape) return <circle key={key} cx={shape.c[0]} cy={shape.c[1]} r={shape.c[2]} />;
  if ('rect' in shape) {
    const [x, y, width, height, rx] = shape.rect;
    return <rect key={key} x={x} y={y} width={width} height={height} rx={rx} />;
  }
  return <circle key={key} className="pt" cx={shape.dot[0]} cy={shape.dot[1]} r={shape.dot[2]} />;
}

/** One icon from the set, by name. */
export function Icon({ name, size, className = '', style, onClick, title }: IconProps & { name: IconName }) {
  const shapes: readonly IconShape[] | undefined = ICONS[name];
  if (!shapes) return null;
  return (
    <span
      className={`sk-icon ${sizeClass(size)} ${className}`.trim()}
      style={style}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      title={title}
      aria-hidden={title ? undefined : true}
      data-icon={name}
    >
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" focusable="false">
        {shapes.map(renderShape)}
      </svg>
    </span>
  );
}

function named(name: IconName, displayName: string) {
  const Component = (props: IconProps) => <Icon name={name} {...props} />;
  Component.displayName = displayName;
  return Component;
}

/* ---- Brand logo (keeps its own drawing) ---- */
export function LogoIcon(props: IconProps) {
  const rawId = useId();
  const prismId = `sk-icon-prism-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <span
      className={`sk-icon sk-icon-logo ${props.size === 'sm' ? 'sk-icon-sm' : props.size === 'lg' ? 'sk-icon-lg' : props.size === 'xl' ? 'sk-icon-xl' : props.size === '2xl' ? 'sk-icon-2xl' : ''} ${props.className || ''}`.trim()}
      style={props.style}
      onClick={props.onClick}
      role={props.onClick ? 'button' : undefined}
      tabIndex={props.onClick ? 0 : undefined}
      title={props.title}
      aria-hidden={props.title ? undefined : true}
    >
      <svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" focusable="false">
        <defs>
          <linearGradient id={prismId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--accent-butter, #F5E5BE)" />
            <stop offset="0.33" stopColor="var(--accent-blush, #F2D5D2)" />
            <stop offset="0.66" stopColor="var(--accent-rose, #E5B8B0)" />
            <stop offset="1" stopColor="var(--accent-lilac, #DCC8DC)" />
          </linearGradient>
        </defs>
        <path
          d="M 23 6 H 11 a 5 5 0 0 0 0 10 H 21 a 5 5 0 0 1 0 10 H 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="13"
          y1="16"
          x2="19"
          y2="16"
          stroke={`url(#${prismId})`}
          strokeWidth="4.5"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/** A colour swatch, not an icon: the dot shows the colour itself. */
export function ColorDot({ color = '#6C63FF' }: { color?: string }) {
  return (
    <span className="sk-icon" style={{ width: '0.5em', height: '0.5em', minWidth: 8, minHeight: 8 }}>
      <svg viewBox="0 0 8 8" xmlns="http://www.w3.org/2000/svg">
        <circle cx="4" cy="4" r="3.5" fill={color} stroke="none" />
      </svg>
    </span>
  );
}

/* ---- Named icons (kept for existing call sites) ---- */
export const SidebarIcon = named('sidebar', 'SidebarIcon');
export const ModulesIcon = named('modules', 'ModulesIcon');
export const LiteratureIcon = named('literature', 'LiteratureIcon');
export const ReadingListIcon = named('readingList', 'ReadingListIcon');
export const GraphIcon = named('graph', 'GraphIcon');
export const RenameIcon = named('rename', 'RenameIcon');
export const CopyIcon = named('copy', 'CopyIcon');
export const TrashIcon = named('trash', 'TrashIcon');
export const TrashFullIcon = named('trashFull', 'TrashFullIcon');
export const CloseIcon = named('close', 'CloseIcon');
export const AddIcon = named('add', 'AddIcon');
export const ChevronUpIcon = named('chevronUp', 'ChevronUpIcon');
export const ChevronDownIcon = named('chevronDown', 'ChevronDownIcon');
export const ChevronLeftIcon = named('chevronLeft', 'ChevronLeftIcon');
export const ChevronRightIcon = named('chevronRight', 'ChevronRightIcon');
export const ArrowUpIcon = named('arrowUp', 'ArrowUpIcon');
export const ArrowDownIcon = named('arrowDown', 'ArrowDownIcon');
export const RestoreIcon = named('restore', 'RestoreIcon');
export const DragIcon = named('drag', 'DragIcon');
export const SearchIcon = named('search', 'SearchIcon');
export const SettingsIcon = named('settings', 'SettingsIcon');
export const ExportIcon = named('export', 'ExportIcon');
export const SyncIcon = named('sync', 'SyncIcon');
export const UploadIcon = named('upload', 'UploadIcon');
export const NotesIcon = named('notes', 'NotesIcon');
export const AnnotationIcon = named('annotation', 'AnnotationIcon');
export const StarIcon = named('star', 'StarIcon');
export const LinkIcon = named('link', 'LinkIcon');
export const UnlinkIcon = named('unlink', 'UnlinkIcon');
export const CiteIcon = named('cite', 'CiteIcon');
export const BackIcon = named('arrowLeft', 'BackIcon');
export const CheckIcon = named('check', 'CheckIcon');
export const PendingIcon = named('pending', 'PendingIcon');
export const ErrorIcon = named('error', 'ErrorIcon');
export const WarningIcon = named('warning', 'WarningIcon');
export const OfflineIcon = named('offline', 'OfflineIcon');
export const LectureIcon = named('lecture', 'LectureIcon');
export const PDFIcon = named('pdf', 'PDFIcon');
export const UploadFileIcon = named('uploadFile', 'UploadFileIcon');
export const ExternalLinkIcon = named('externalLink', 'ExternalLinkIcon');
export const MoreIcon = named('more', 'MoreIcon');
export const SparkIcon = named('spark', 'SparkIcon');
export const FlashcardIcon = named('flashcard', 'FlashcardIcon');
export const CodeIcon = named('code', 'CodeIcon');
export const MindMapIcon = named('mindMap', 'MindMapIcon');
export const LightbulbIcon = named('lightbulb', 'LightbulbIcon');
export const BrainIcon = named('brain', 'BrainIcon');
export const HighlightIcon = named('highlight', 'HighlightIcon');
export const PenIcon = named('pen', 'PenIcon');
export const BookmarkIcon = named('bookmark', 'BookmarkIcon');
export const PinIcon = named('park', 'PinIcon');
export const CornellIcon = named('cornell', 'CornellIcon');
export const Heading1Icon = named('h1', 'Heading1Icon');
export const Heading2Icon = named('h2', 'Heading2Icon');
export const Heading3Icon = named('h3', 'Heading3Icon');
export const BoldIcon = named('bold', 'BoldIcon');
export const ItalicIcon = named('italic', 'ItalicIcon');
export const UnderlineIcon = named('underline', 'UnderlineIcon');
export const StrikeIcon = named('strike', 'StrikeIcon');
export const HighlightClearIcon = named('highlightClear', 'HighlightClearIcon');
export const BulletListIcon = named('bulletList', 'BulletListIcon');
export const OrderedListIcon = named('orderedList', 'OrderedListIcon');
export const QuoteIcon = named('quote', 'QuoteIcon');
export const EquationIcon = named('equation', 'EquationIcon');
export const SigmaIcon = named('sigma', 'SigmaIcon');
export const ImageIcon = named('image', 'ImageIcon');
export const UndoIcon = named('undo', 'UndoIcon');
export const RedoIcon = named('redo', 'RedoIcon');
export const SaveIcon = named('save', 'SaveIcon');
export const KeyboardIcon = named('keyboard', 'KeyboardIcon');
export const ZoomInIcon = named('zoomIn', 'ZoomInIcon');
export const ZoomOutIcon = named('zoomOut', 'ZoomOutIcon');
export const MaximizeIcon = named('maximize', 'MaximizeIcon');
export const SunIcon = named('sun', 'SunIcon');
export const MoonIcon = named('moon', 'MoonIcon');
export const SystemIcon = named('system', 'SystemIcon');

export default Icon;
