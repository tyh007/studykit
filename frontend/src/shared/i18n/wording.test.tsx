/** v0.6 S1: a course's words, swapped in for keys that have a course variant. */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useT, WordingProvider } from '.';

function Words() {
  const t = useT();
  return (
    <p data-testid="words">
      {t('board.drawer.title')} / {t('board.empty')}
    </p>
  );
}

describe('WordingProvider', () => {
  it('a course says "Slides"; keys without a course variant are unchanged', () => {
    render(
      <WordingProvider wording="course">
        <Words />
      </WordingProvider>,
    );
    expect(screen.getByTestId('words')).toHaveTextContent('Slides / Double-click anywhere to write a card');
  });

  it('without a wording nothing changes', () => {
    render(
      <WordingProvider wording={null}>
        <Words />
      </WordingProvider>,
    );
    expect(screen.getByTestId('words')).toHaveTextContent('Sources /');
  });
});
