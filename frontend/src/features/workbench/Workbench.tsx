/**
 * StudyKit v0.5 — generic project workbench layout (ADR-003 §1–§2).
 *
 * Mode-agnostic: the host supplies the explorer, the editor registry
 * and titles. The workbench owns layout, tabs and the side bar.
 *
 * P1 renders one editor group and mounts only the active editor, so
 * heavy editors (PDF readers, canvases) do not stay alive in hidden
 * tabs.
 */

import React from 'react';
import './workbench.css';
import { inputKey, SIDE_WIDTH_DEFAULT, SIDE_WIDTH_MAX, SIDE_WIDTH_MIN, type EditorInput } from './workbenchState';
import { PaneSeparator, usePaneLayout, type PaneLayout, type PaneSpec } from '../../shared/layout';
import { useT } from '../../shared/i18n';
import type { WorkbenchController } from './useWorkbenchState';
import { ChevronDownIcon, ChevronRightIcon, CloseIcon } from '../../components/ui/Icons';

export interface EditorDefinition {
  /** Render the editor for `input`. Called only for the active tab. */
  render(input: EditorInput): React.ReactNode;
}

export interface WorkbenchProps {
  readonly controller: WorkbenchController;
  readonly editors: Readonly<Record<string, EditorDefinition>>;
  readonly titleFor: (input: EditorInput) => string;
  /** Side bar content (the explorer). */
  readonly explorer: React.ReactNode;
  /** Accessible name of the side bar, e.g. "Project explorer". */
  readonly explorerLabel: string;
  /** Shown in the editor area when no tab is open. */
  readonly emptyState: React.ReactNode;
  /**
   * Optional bottom panel (e.g. "What's missing"). Omit it until there
   * is something to show: regions appear when they are useful.
   */
  readonly panel?: {
    readonly title: string;
    /** One line shown next to the title, also when collapsed. */
    readonly summary?: string;
    readonly content: React.ReactNode;
  };
  /**
   * Optional right-hand side bar (the project AI, P4), shown while
   * `state.aiOpen`. Below 1180 px it floats over the editor.
   */
  readonly aside?: {
    readonly label: string;
    readonly content: React.ReactNode;
  };
  /** Shown at the end of the tab bar (e.g. the Ask button). */
  readonly tabBarEnd?: React.ReactNode;
}

/** The explorer side bar; its width and open state live in the workbench state. */
const SIDE_PANE: PaneSpec = { id: 'workbench.side', defaultWidth: SIDE_WIDTH_DEFAULT, min: SIDE_WIDTH_MIN, max: SIDE_WIDTH_MAX, collapsible: true };
/** The right-hand side bar (the project AI; the conversation in v0.6). Width per device; open state in the workbench state. */
export const ASIDE_PANE: PaneSpec = { id: 'workbench.aside', defaultWidth: 340, min: 260, max: 680, collapsible: true };

function useNarrowViewport(maxWidth: number): boolean {
  const query = `(max-width: ${maxWidth}px)`;
  const get = (): boolean =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false;
  const [narrow, setNarrow] = React.useState(get);
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = (): void => setNarrow(mql.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, [query]);
  return narrow;
}

export function Workbench(props: WorkbenchProps): React.ReactElement {
  const { controller, editors, titleFor } = props;
  const { state } = controller;
  const t = useT();
  const [asideLayout, setAsideLayout] = usePaneLayout(ASIDE_PANE);
  const narrow = useNarrowViewport(1023);
  const asideFloats = useNarrowViewport(1179);
  const asideVisible = Boolean(props.aside) && state.aiOpen;
  const [overlayOpen, setOverlayOpen] = React.useState(false);
  const sideVisible = narrow ? overlayOpen : state.sideOpen;
  const activeTab = state.tabs[state.active] ?? null;

  const toggleSide = (): void => {
    if (narrow) setOverlayOpen((v) => !v);
    else controller.setSideOpen(!state.sideOpen);
  };

  // Close the narrow-screen overlay once something is opened from it.
  const activeKey = activeTab ? inputKey(activeTab.input) : '';
  React.useEffect(() => {
    if (narrow) setOverlayOpen(false);
  }, [activeKey, narrow]);

  const sideLayout: PaneLayout = { width: state.sideWidth, collapsed: !state.sideOpen };
  const onSideLayout = (next: PaneLayout): void => {
    controller.setSideWidth(next.width);
    controller.setSideOpen(!next.collapsed);
  };
  const asidePaneLayout: PaneLayout = { width: asideLayout.width, collapsed: !state.aiOpen };
  const onAsideLayout = (next: PaneLayout, commit: boolean): void => {
    setAsideLayout({ width: next.width, collapsed: false }, commit);
    controller.setAiOpen(!next.collapsed);
  };
  const asideResizable = Boolean(props.aside) && !asideFloats;

  const definition = activeTab ? editors[activeTab.input.kind] : undefined;

  return (
    <div
      className={`workbench${narrow ? ' workbench--narrow' : ''}${sideVisible ? ' workbench--side-open' : ''}${
        asideVisible ? ` workbench--aside-open${asideFloats ? ' workbench--aside-float' : ''}` : ''
      }`}
      data-testid="workbench"
      style={{ '--workbench-side-width': `${state.sideWidth}px`, '--workbench-aside-width': `${asideLayout.width}px` } as React.CSSProperties}
    >
      {sideVisible && (
        <aside id="workbench-side" className="workbench-side" aria-label={props.explorerLabel} data-testid="workbench-side">
          {props.explorer}
        </aside>
      )}
      {!narrow && (
        <PaneSeparator
          spec={SIDE_PANE}
          layout={sideLayout}
          onLayout={onSideLayout}
          paneSide="left"
          name={t('pane.explorer')}
          {...(sideVisible ? { controls: 'workbench-side' } : {})}
          className={sideVisible ? 'workbench-splitter' : 'pane-separator--edge-left'}
          testId="workbench-side-separator"
        />
      )}
      {narrow && sideVisible && (
        <div className="workbench-scrim" aria-hidden="true" onClick={() => setOverlayOpen(false)} />
      )}
      <section className="workbench-main" aria-label="Editors">
        <div className="workbench-tabbar">
          <button
            type="button"
            className="workbench-icon-button"
            onClick={toggleSide}
            aria-label={sideVisible ? 'Hide side bar' : 'Show side bar'}
            aria-expanded={sideVisible}
            data-testid="workbench-toggle-side"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" />
              <line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" />
            </svg>
          </button>
          <div className="workbench-tabs" role="tablist" aria-label="Open editors">
            {state.tabs.map((tab, index) => {
              const title = titleFor(tab.input);
              const selected = index === state.active;
              return (
                <div
                  key={inputKey(tab.input)}
                  className={`workbench-tab${selected ? ' is-active' : ''}${tab.preview ? ' is-preview' : ''}`}
                  data-testid="workbench-tab"
                  data-editor-kind={tab.input.kind}
                >
                  <button
                    type="button"
                    role="tab"
                    id={`workbench-tab-${index}`}
                    aria-selected={selected}
                    aria-controls="workbench-editor"
                    className="workbench-tab-label"
                    title={tab.preview ? `${title} (preview)` : title}
                    onClick={() => controller.activate(index)}
                    onDoubleClick={() => controller.pin(index)}
                    onAuxClick={(e) => {
                      if (e.button === 1) controller.close(index);
                    }}
                  >
                    {title}
                  </button>
                  <button
                    type="button"
                    className="workbench-tab-close"
                    aria-label={`Close ${title}`}
                    onClick={() => controller.close(index)}
                  >
                    <CloseIcon size="sm" />
                  </button>
                </div>
              );
            })}
          </div>
          {props.tabBarEnd ? <div className="workbench-tabbar-end">{props.tabBarEnd}</div> : null}
        </div>
        <div
          className="workbench-editor"
          id="workbench-editor"
          role={activeTab ? 'tabpanel' : undefined}
          aria-labelledby={activeTab ? `workbench-tab-${state.active}` : undefined}
          data-testid="workbench-editor"
          data-editor-kind={activeTab?.input.kind}
          // First interaction inside a preview editor pins it (VS Code).
          onInputCapture={() => {
            if (activeTab?.preview) controller.pin(state.active);
          }}
        >
          {activeTab && definition ? (
            <React.Suspense
              fallback={<p className="workbench-loading sk-delayed-fallback" role="status">Loading…</p>}
            >
              <React.Fragment key={inputKey(activeTab.input)}>{definition.render(activeTab.input)}</React.Fragment>
            </React.Suspense>
          ) : activeTab ? (
            <p className="workbench-loading" role="status">This item can’t be opened here.</p>
          ) : (
            props.emptyState
          )}
        </div>
        {props.panel ? (
          <section
            className={`workbench-panel${state.panelOpen ? ' is-open' : ''}`}
            aria-label={props.panel.title}
            data-testid="workbench-panel"
          >
            <button
              type="button"
              className="workbench-panel-header"
              aria-expanded={state.panelOpen}
              aria-controls="workbench-panel-body"
              onClick={() => controller.setPanelOpen(!state.panelOpen)}
              data-testid="workbench-panel-toggle"
            >
              <span className="workbench-panel-chevron" aria-hidden="true">
                {state.panelOpen ? <ChevronDownIcon size="sm" /> : <ChevronRightIcon size="sm" />}
              </span>
              <span className="workbench-panel-title">{props.panel.title}</span>
              {props.panel.summary ? <span className="workbench-panel-summary">{props.panel.summary}</span> : null}
            </button>
            {state.panelOpen ? (
              <div className="workbench-panel-body" id="workbench-panel-body">
                {props.panel.content}
              </div>
            ) : null}
          </section>
        ) : null}
      </section>
      {asideVisible && props.aside ? (
        <aside id="workbench-aside" className="workbench-aside" aria-label={props.aside.label} data-testid="workbench-aside">
          {props.aside.content}
        </aside>
      ) : null}
      {asideResizable && props.aside ? (
        // One bar, open or not, so a drag that opens the pane keeps going and is saved.
        <PaneSeparator
          spec={ASIDE_PANE}
          layout={asidePaneLayout}
          onLayout={onAsideLayout}
          paneSide="right"
          name={props.aside.label}
          {...(asideVisible ? { controls: 'workbench-aside' } : {})}
          className="pane-separator--edge-right workbench-aside-separator"
          style={asideVisible ? { right: asideLayout.width - 3 } : undefined}
          testId="workbench-aside-separator"
        />
      ) : null}
    </div>
  );
}
