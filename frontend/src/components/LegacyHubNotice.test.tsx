import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { LegacyHubNotice } from './LegacyHubNotice';
import { featureFlagOverrideKey } from '../app/feature-flags';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('v0.3 interface: where the old literature hub was (P7b)', () => {
  it('says the library moved to Research and how to bring old projects in', () => {
    render(<LegacyHubNotice mode="literature" />);
    expect(screen.getByRole('heading')).toHaveTextContent('The literature library is now part of Research');
    expect(screen.getByTestId('legacy-hub-notice')).toHaveTextContent('Bring it in');
  });

  it('“Open Research” switches this browser to the new interface, as the desktop app opens', () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload, hash: '' } as Location);
    render(<LegacyHubNotice mode="canvas" />);
    fireEvent.click(screen.getByTestId('legacy-hub-open-research'));
    for (const flag of ['v04Shell', 'v04Research', 'v04Canvas', 'v05Workbench'] as const) {
      expect(localStorage.getItem(featureFlagOverrideKey(flag))).toBe('1');
    }
    expect(reload).toHaveBeenCalled();
  });

  it('is a single line in the sidebar', () => {
    render(<LegacyHubNotice mode="canvas" compact />);
    expect(screen.getByTestId('legacy-hub-notice-compact')).toHaveTextContent('The research canvas has moved to Research.');
  });
});
