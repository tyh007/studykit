/**
 * Text selection on a pdf.js text layer, as pdf.js's own viewer does it
 * (pdfjs-dist 4.10, `TextLayerBuilder#bindMouse` and its global selection
 * listener). We render with the low-level `TextLayer`, which leaves this
 * out; without it a drag that crosses the gap between two lines lands on
 * the layer itself and the browser starts the selection at the top of the
 * page (v0.5 alpha walkthrough).
 *
 * How it works: an `.endOfContent` block sits after the text. While a
 * selection is being made the layer is `.selecting`, which stretches that
 * block over the whole layer (see pdf-text-layer.css), so the pointer is
 * always over something unselectable rather than over the layer's own
 * box. During the drag the block is moved next to the moving end of the
 * selection, which keeps WebKit and Chromium from jumping.
 */

export function bindTextLayerSelection(layer: HTMLElement): () => void {
  const end = document.createElement('div');
  end.className = 'endOfContent';
  layer.append(end);

  const removers: Array<() => void> = [];
  const on = (target: EventTarget, type: string, listener: () => void): void => {
    target.addEventListener(type, listener);
    removers.push(() => target.removeEventListener(type, listener));
  };

  const reset = (): void => {
    layer.append(end);
    end.style.width = '';
    end.style.height = '';
    layer.classList.remove('selecting');
  };

  on(layer, 'mousedown', () => layer.classList.add('selecting'));

  let pointerDown = false;
  on(document, 'pointerdown', () => {
    pointerDown = true;
  });
  on(
    document,
    'pointerup',
    () => {
      pointerDown = false;
      reset();
    },
  );
  on(
    window,
    'blur',
    () => {
      pointerDown = false;
      reset();
    },
  );
  on(document, 'keyup', () => {
    if (!pointerDown) reset();
  });

  let isFirefox: boolean | undefined;
  let prevRange: Range | undefined;
  on(
    document,
    'selectionchange',
    () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) {
        reset();
        return;
      }
      let active = false;
      for (let i = 0; i < selection.rangeCount; i++) {
        if (selection.getRangeAt(i).intersectsNode(layer)) active = true;
      }
      if (!active) {
        reset();
        return;
      }
      layer.classList.add('selecting');

      isFirefox ??= getComputedStyle(layer).getPropertyValue('-moz-user-select') === 'none';
      if (isFirefox) return;

      const range = selection.getRangeAt(0);
      const modifyStart =
        prevRange !== undefined &&
        (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
      const parent = (anchor as Element | null)?.parentElement;
      if (anchor && parent && parent.closest('.textLayer') === layer) {
        end.style.width = layer.style.width;
        end.style.height = layer.style.height;
        parent.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
      }
      prevRange = range.cloneRange();
    },
  );

  return () => {
    for (const remove of removers) remove();
    end.remove();
    layer.classList.remove('selecting');
  };
}
