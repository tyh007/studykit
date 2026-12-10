/**
 * The "⋯" beside a project's or course's name: the pages ⌘K lists under
 * "Go to" (details and members, excerpts, design, what the AI remembers,
 * skills…), for people who do not use the keyboard.
 */

import React from 'react';
import { Icon } from '../../components/ui/Icons';
import type { BoardPlace } from '../../features/board/content';
import { useT } from '../../shared/i18n';

export function PlacesMenu(props: { readonly places: readonly BoardPlace[] }): React.ReactElement | null {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const closeOnOutside = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      if (next) {
        event.preventDefault();
        next.focus();
      }
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (props.places.length === 0) return null;
  return (
    <div className="project-view__places" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="project-view__places-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('project.places')}
        title={t('project.places')}
        onClick={() => setOpen((v) => !v)}
        data-testid="project-places"
      >
        <Icon name="more" size="sm" />
      </button>
      {open && (
        <div ref={menuRef} className="project-view__places-menu" role="menu" aria-label={t('project.places')} data-testid="project-places-menu">
          {props.places.map((place) => (
            <button
              key={place.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                place.run();
              }}
              data-testid={`project-place-${place.id}`}
            >
              <Icon name={place.icon} size="sm" />
              <span>{place.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
