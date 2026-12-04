/**
 * Development-only gallery of the Ink & Point icon set: open the app with
 * `?icons`. Each icon is shown at 16, 20 and 24 px and once enlarged over
 * the 24 grid with the 3–21 drawing area marked, so drawings can be
 * checked by eye. Not part of the product; never built into production.
 */

import { useState } from 'react';
import { Icon } from './Icons';
import { ICON_NAMES, LETTERFORM_ICONS } from './iconData';

const DOT_COLOURS = ['currentColor', 'var(--color-primary, #6C63FF)', '#D9822B'];

export default function IconGallery() {
  const [dot, setDot] = useState(0);
  const [selected, setSelected] = useState<string>(ICON_NAMES[0]!);
  return (
    <main className="sk-icon-gallery" style={{ ['--i-dot' as string]: DOT_COLOURS[dot] }}>
      <header className="sk-icon-gallery__header">
        <h1>Ink &amp; Point — {ICON_NAMES.length} icons</h1>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDot((d) => (d + 1) % DOT_COLOURS.length)}>
          Dot colour: {DOT_COLOURS[dot]}
        </button>
      </header>
      <section className="sk-icon-gallery__zoom" aria-label={`${selected}, enlarged`}>
        <div className="sk-icon-gallery__canvas">
          <svg viewBox="0 0 24 24" className="sk-icon-gallery__grid" aria-hidden>
            {Array.from({ length: 25 }, (_, i) => (
              <g key={i}>
                <line x1={i} y1={0} x2={i} y2={24} />
                <line x1={0} y1={i} x2={24} y2={i} />
              </g>
            ))}
            <rect x={3} y={3} width={18} height={18} className="sk-icon-gallery__safe" />
          </svg>
          <Icon name={selected as never} className="sk-icon-gallery__big" />
        </div>
        <p>
          <strong>{selected}</strong>
          {LETTERFORM_ICONS.has(selected as never) ? ' — letterform exception' : ''}
        </p>
      </section>
      <ul className="sk-icon-gallery__list">
        {ICON_NAMES.map((name) => (
          <li key={name}>
            <button type="button" aria-pressed={name === selected} onClick={() => setSelected(name)}>
              <span className="sk-icon-gallery__sizes">
                <Icon name={name} size="sm" />
                <Icon name={name} size="lg" />
                <Icon name={name} size="xl" />
              </span>
              <span className="sk-icon-gallery__name">{name}</span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
