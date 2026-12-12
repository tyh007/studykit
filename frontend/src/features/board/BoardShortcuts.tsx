/**
 * Discoverability P2: every key the board knows, on one card (the "?"
 * button, or the ? key). Until now this was only read out to screen
 * readers (`board.help`).
 */

import React from 'react';
import { Icon } from '../../components/ui/Icons';
import { useT, type MessageKey } from '../../shared/i18n';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';

/** Keys, then what they do. */
const ROWS: readonly (readonly [keys: string, does: MessageKey])[] = [
  ['board.keys.doubleClick', 'board.keys.does.write'],
  ['↵', 'board.keys.does.edit'],
  ['⌫ / Delete', 'board.keys.does.delete'],
  [`${MOD} Z`, 'board.keys.does.undo'],
  [`${MOD} A`, 'board.keys.does.all'],
  ['← ↑ → ↓', 'board.keys.does.move'],
  ['Tab', 'board.keys.does.next'],
  ['L', 'board.keys.does.link'],
  ['G', 'board.keys.does.group'],
  [`${MOD} ↵`, 'board.keys.does.discuss'],
  ['board.keys.space', 'board.keys.does.pan'],
  [`${MOD} + / ${MOD} −`, 'board.keys.does.zoom'],
  [`${MOD} 0`, 'board.keys.does.zoomReset'],
  ['⇧ 1', 'board.keys.does.fit'],
  [`${MOD} K`, 'board.keys.does.palette'],
  ['Esc', 'board.keys.does.escape'],
  ['?', 'board.keys.does.help'],
];

export function BoardShortcuts(props: { readonly onClose: () => void }): React.ReactElement {
  const t = useT();
  const ref = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      ref={ref}
      className="board-shortcuts"
      role="dialog"
      aria-label={t('board.keys.title')}
      tabIndex={-1}
      data-board-ui=""
      data-testid="board-shortcuts"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || e.key === '?') props.onClose();
      }}
    >
      <div className="board-shortcuts__head">
        <h2>{t('board.keys.title')}</h2>
        <button type="button" className="board__tool" onClick={props.onClose} aria-label={t('board.keys.close')} data-testid="board-shortcuts-close">
          <Icon name="close" size="sm" />
        </button>
      </div>
      <table>
        <tbody>
          {ROWS.map(([keys, does]) => (
            <tr key={does}>
              <td>
                <kbd>{keys.startsWith('board.keys.') ? t(keys as MessageKey) : keys}</kbd>
              </td>
              <td>{t(does)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
