/**
 * #70: the raster record as the pipeline last left it, shared between the
 * upload control (which follows it) and the map (which draws from it).
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { publishRasterRow, currentRasterRow, resetRasterRows, useRasterRow } from '../../src/hooks/useRasterRow';

const A = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';
const B = '63396683-e348-4de5-8be2-0d1710fae184';
const Show = ({ uuid, fetchRow }) => <div data-testid="row">{useRasterRow(uuid, fetchRow)?.status_text_value ?? 'none'}</div>;

beforeEach(() => resetRasterRows());

describe('useRasterRow', () => {
  it('shows what was published for its record, and follows later changes', () => {
    render(<Show uuid={A} />);
    expect(screen.getByTestId('row')).toHaveTextContent('none');
    act(() => publishRasterRow({ uuid: A, status_text_value: 'processing' }));
    expect(screen.getByTestId('row')).toHaveTextContent('processing');
    act(() => publishRasterRow({ uuid: A, status_text_value: 'ready' }));
    expect(screen.getByTestId('row')).toHaveTextContent('ready');
  });

  it('keeps records apart', () => {
    render(<Show uuid={A} />);
    act(() => publishRasterRow({ uuid: B, status_text_value: 'failed' }));
    expect(screen.getByTestId('row')).toHaveTextContent('none');
    expect(currentRasterRow(B).status_text_value).toBe('failed');
  });

  it('fetches the record itself when nobody has published it', async () => {
    const fetchRow = vi.fn(async (uuid) => ({ uuid, status_text_value: 'ready' }));
    render(<Show uuid={A} fetchRow={fetchRow} />);
    await waitFor(() => expect(screen.getByTestId('row')).toHaveTextContent('ready'));
    expect(fetchRow).toHaveBeenCalledTimes(1);
    expect(fetchRow).toHaveBeenCalledWith(A);
  });

  it('does not fetch a record that is already known', () => {
    publishRasterRow({ uuid: A, status_text_value: 'uploaded' });
    const fetchRow = vi.fn();
    render(<Show uuid={A} fetchRow={fetchRow} />);
    expect(screen.getByTestId('row')).toHaveTextContent('uploaded');
    expect(fetchRow).not.toHaveBeenCalled();
  });

  it('does not let its own slow fetch overwrite a newer published row', async () => {
    let answer;
    const fetchRow = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    render(<Show uuid={A} fetchRow={fetchRow} />);
    act(() => publishRasterRow({ uuid: A, status_text_value: 'ready' }));
    await act(async () => { answer({ uuid: A, status_text_value: 'uploading' }); });
    expect(screen.getByTestId('row')).toHaveTextContent('ready');
  });

  it('ignores an empty row and survives a failed fetch', async () => {
    publishRasterRow(null);
    render(<Show uuid={A} fetchRow={async () => { throw new Error('offline'); }} />);
    await act(async () => {});
    expect(screen.getByTestId('row')).toHaveTextContent('none');
  });
});
