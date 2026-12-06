/**
 * ComingLater: a menu entry whose page isn't built yet says so, instead of
 * quietly opening another page (#60, #61).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// PageHeader reads the store (list drawer, current record); none of it
// matters to a page with no list.
vi.mock('components/layout/PageHeader', () => ({
  default: ({ title }) => <h1>{title}</h1>,
}));

import ComingLater from '../../../src/components/layout/ComingLater';

describe('ComingLater', () => {
  it('names the page and says what is coming', () => {
    render(<ComingLater title="Find Photogrammetry" message="Not recorded yet." />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Find Photogrammetry');
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Coming later');
    expect(status.textContent).toContain('Not recorded yet.');
  });
});
