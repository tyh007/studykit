import { afterEach, describe, expect, it } from 'vitest';
import { bindTextLayerSelection } from './textLayerSelection';

afterEach(() => {
  document.body.replaceChildren();
});

function layer(): HTMLElement {
  const div = document.createElement('div');
  div.className = 'textLayer';
  for (const text of ['Line one', 'Line two']) {
    const span = document.createElement('span');
    span.textContent = text;
    div.append(span);
  }
  document.body.append(div);
  return div;
}

describe('pdf text layer selection (v0.5 alpha walkthrough)', () => {
  it('adds the end-of-content block pdf.js needs to keep drags from jumping to the top', () => {
    const div = layer();
    bindTextLayerSelection(div);
    expect(div.lastElementChild).toHaveClass('endOfContent');
  });

  it('is “selecting” from mouse down until the pointer is released', () => {
    const div = layer();
    bindTextLayerSelection(div);
    div.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(div).toHaveClass('selecting');
    document.dispatchEvent(new Event('pointerup'));
    expect(div).not.toHaveClass('selecting');
    expect(div.lastElementChild).toHaveClass('endOfContent');
  });

  it('unbinds cleanly when the page changes', () => {
    const div = layer();
    const unbind = bindTextLayerSelection(div);
    unbind();
    expect(div.querySelector('.endOfContent')).toBeNull();
    div.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(div).not.toHaveClass('selecting');
  });
});
