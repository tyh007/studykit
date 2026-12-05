import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import './pdf-text-layer.css';
import { getAuthToken } from '../../../application/dataApi';
import { bindTextLayerSelection } from './textLayerSelection';
import { ZoomInIcon, ZoomOutIcon } from '../../../components/ui/Icons';
import { useT } from '../../../shared/i18n';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export type LiteraturePDFSource =
  | {
      kind: 'remote';
      paperId: string;
      /**
       * Optional canonical asset id. The Research slice
       * threads this into the Evidence locator so a
       * `paper-page` locator carries the same id the
       * `WorkAsset` row uses. The legacy v0.3 paper id
       * (the `paperId`) is also valid for round-trip via
       * `dataApi.literaturePapers.list`, but a
       * `WorkAsset.id` is the preferred key.
       */
      assetId?: string;
    }
  | { kind: 'local-blob'; blob: Blob; assetId: string }
  | { kind: 'local-url'; url: string; assetId: string };

interface LiteraturePDFViewerProps {
  /**
   * The PDF source. When `kind === 'remote'` the v0.3
   * `/api/literature/papers/{paperId}/download` path is
   * used (sync workspace only). When `kind === 'local-*'`
   * the PDF is loaded from a Blob / object URL — the
   * local workspace path used by the Research Reader.
   *
   * `paperId` is preserved as a backward-compatible
   * shortcut for the v0.3 surface tree.
   */
  source: LiteraturePDFSource;
  currentPageIndex: number;
  totalPages: number;
  onPageChange: (index: number) => void;
  onTotalPagesChange: (total: number) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  /** Drawn over the page, in page-relative (percent) coordinates. It
   *  lets clicks through except on its own controls. */
  annotationOverlay?: React.ReactNode;
  /** Called each time a page and its selectable text have rendered. */
  onPageRendered?: (page: { readonly pageEl: HTMLElement; readonly textLayer: HTMLElement; readonly pageIndex: number }) => void;
  /** Draw the page and zoom controls. Off when the host draws its own (the board's card reader). */
  showToolbar?: boolean;
  /** Shown while the file loads; defaults to the legacy English text. */
  loadingLabel?: string;
}

export default function LiteraturePDFViewer({
  source,
  currentPageIndex,
  totalPages,
  onPageChange,
  onTotalPagesChange,
  zoom,
  onZoomChange,
  annotationOverlay,
  onPageRendered,
  showToolbar = true,
  loadingLabel,
}: LiteraturePDFViewerProps) {
  const t = useT();
  const pageRef = useRef<HTMLDivElement>(null);
  const onRenderedRef = useRef(onPageRendered);
  onRenderedRef.current = onPageRendered;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Selectable text over the canvas, so passages can be highlighted and
  // captured as excerpts.
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPdfDoc(null);

    (async (): Promise<void> => {
      try {
        let pdf: pdfjsLib.PDFDocumentProxy;
        if (source.kind === 'remote') {
          const apiBase = (typeof window !== 'undefined' && (window as any).__ENV?.VITE_API_URL)
            ? (window as any).__ENV.VITE_API_URL
            : import.meta.env.VITE_API_URL || '';
          const pdfUrl = `${apiBase}/api/literature/papers/${source.paperId}/download`;
          const token = getAuthToken();
          const httpHeaders: Record<string, string> = {};
          if (token) httpHeaders['Authorization'] = `Bearer ${token}`;
          pdf = await pdfjsLib.getDocument({ url: pdfUrl, httpHeaders }).promise;
        } else if (source.kind === 'local-url') {
          pdf = await pdfjsLib.getDocument({ url: source.url }).promise;
        } else {
          const bytes = new Uint8Array(await source.blob.arrayBuffer());
          pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
        }
        if (!cancelled) {
          setPdfDoc(pdf);
          onTotalPagesChange(pdf.numPages);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('pdf.failed'));
          setLoading(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [source, onTotalPagesChange]);

  // A page past the end (a stale link, a shorter replacement file): show the last one instead.
  const outOfRange = pdfDoc !== null && currentPageIndex >= pdfDoc.numPages;
  useEffect(() => {
    if (outOfRange) onPageChange(Math.max(0, pdfDoc.numPages - 1));
  }, [outOfRange, pdfDoc, onPageChange]);

  // Render current page. One render at a time: pdf.js refuses a second render on a canvas
  // still in use, which fast page turns would otherwise cause.
  const renderChain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || outOfRange) return;

    let cancelled = false;
    let textLayer: pdfjsLib.TextLayer | null = null;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    let unbindSelection: (() => void) | null = null;
    const previous = renderChain.current;
    const renderPage = async () => {
      try {
        await previous;
        if (cancelled) return;
        const page = await pdfDoc.getPage(currentPageIndex + 1);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: zoom / 100 });
        const canvas = canvasRef.current;
        if (!canvas) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        await renderTask!.promise;
        if (cancelled) return;

        const layerDiv = textLayerRef.current;
        if (layerDiv && typeof pdfjsLib.TextLayer === 'function') {
          layerDiv.replaceChildren();
          layerDiv.style.setProperty('--scale-factor', String(viewport.scale));
          textLayer = new pdfjsLib.TextLayer({
            textContentSource: page.streamTextContent(),
            container: layerDiv,
            viewport,
          });
          await textLayer.render();
          if (cancelled) return;
          unbindSelection = bindTextLayerSelection(layerDiv);
        }
        if (!cancelled && pageRef.current && textLayerRef.current) {
          onRenderedRef.current?.({ pageEl: pageRef.current, textLayer: textLayerRef.current, pageIndex: currentPageIndex });
        }
      } catch (err) {
        if (!cancelled) console.error('Page render error:', err);
      }
    };

    const done = renderPage();
    renderChain.current = done;
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      unbindSelection?.();
    };
  }, [pdfDoc, currentPageIndex, zoom, outOfRange]);

  const handlePrev = useCallback(() => {
    if (currentPageIndex > 0) onPageChange(currentPageIndex - 1);
  }, [currentPageIndex, onPageChange]);

  const handleNext = useCallback(() => {
    if (currentPageIndex < totalPages - 1) onPageChange(currentPageIndex + 1);
  }, [currentPageIndex, totalPages, onPageChange]);

  if (error) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
        {error}
      </div>
    );
  }

  return (
    <>
      {showToolbar && <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0.25rem 0', borderBottom: '1px solid var(--color-border)', marginBottom: '0.5rem',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
          <button className="btn btn-ghost btn-sm" onClick={handlePrev} disabled={currentPageIndex === 0 || !pdfDoc}>
            ‹
          </button>
          <span style={{ fontSize: '0.8rem', minWidth: '4rem', textAlign: 'center' }}>
            {pdfDoc ? `${currentPageIndex + 1} / ${totalPages}` : '—'}
          </span>
          <button className="btn btn-ghost btn-sm" onClick={handleNext} disabled={currentPageIndex >= totalPages - 1 || !pdfDoc}>
            ›
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
          <button className="btn btn-ghost btn-sm" onClick={() => onZoomChange(Math.max(25, zoom - 25))} disabled={zoom <= 25} aria-label={t('pdf.zoomOut')} title={t('pdf.zoomOut')}><ZoomOutIcon size="sm" /></button>
          <span style={{ fontSize: '0.75rem', minWidth: '2.5rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>{zoom}%</span>
          <button className="btn btn-ghost btn-sm" onClick={() => onZoomChange(Math.min(200, zoom + 25))} disabled={zoom >= 200} aria-label={t('pdf.zoomIn')} title={t('pdf.zoomIn')}><ZoomInIcon size="sm" /></button>
        </div>
      </div>}
      <div style={{
        // Auto margins (not justify-content) centre the page, so a page
        // wider than the box scrolls instead of being cut off on the left.
        // The side padding leaves room for the excerpt markers.
        position: 'relative', display: 'flex',
        minHeight: 200, overflow: 'auto', background: '#f5f5f5', padding: '0 1.75rem',
      }}>
        {loading && (
          <div style={{ padding: '3rem', margin: '0 auto', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
            {loadingLabel ?? t('pdf.loading')}
          </div>
        )}
        <div ref={pageRef} data-testid="pdf-page" style={{ position: 'relative', display: loading ? 'none' : 'block', margin: '0 auto' }}>
          {/* Not scaled down with max-width: the text layer must stay
              pixel-aligned with the canvas. Wide pages scroll instead. */}
          <canvas ref={canvasRef} style={{ display: 'block' }} />
          <div ref={textLayerRef} className="textLayer" data-testid="pdf-text-layer" />
          {annotationOverlay && (
            <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
              {annotationOverlay}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
