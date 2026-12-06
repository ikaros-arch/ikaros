/**
 * The crate number is read-only in the app (#55): numbers come from the
 * database's sequence, and a typed one would not advance it, so a later new
 * crate could get the same number and fail to save.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import CrateFields from '../../../src/components/sheets/excavation/apothiki/CrateFields';

const CRATE = { uuid: 'c2', identifier: '0002', title: 'Pottery', project: null, year: 2026, location: null, level: 1, active: true };

describe('CrateFields', () => {
  it('shows the crate number but offers no way to type one, even when editing', () => {
    render(<CrateFields currData={CRATE} setCurrData={() => {}} locations={[]} />);
    expect(screen.getByText('0002')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /crate no/i })).toBeNull();
    // The rest of the form is editable, so this is not just a read-only render.
    expect(screen.getByRole('textbox', { name: /title/i })).toBeInTheDocument();
  });
});
