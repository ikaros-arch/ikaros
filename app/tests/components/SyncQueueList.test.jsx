/**
 * Phase I.2, WP6: the sync queue list — each state says what is going on
 * and offers only the actions that make sense for it.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SyncQueueList from '../../src/components/offline/SyncQueueList';

const base = {
  offline: false, canSync: true, running: false, error: null,
  onSyncNow: vi.fn(), onRetry: vi.fn(), onDiscard: vi.fn(), onOpen: vi.fn(),
};
const items = [
  { uuid: 'c1', kind: 'context', label: 'B4 7 (Fill )', state: 'failed', lastError: '400 bad type', route: '/Context/c1' },
  { uuid: 'b1', kind: 'bag', label: 'Bag 12', state: 'blocked', blockedByLabel: 'B4 7 (Fill )', route: '/Bag/Pottery/b1' },
  { uuid: 'f1', kind: 'find', label: 'SF 4', state: 'waiting', route: '/Find/f1' },
];

describe('SyncQueueList', () => {
  it('says all is sent when the queue is empty, with nothing to press', () => {
    render(<SyncQueueList {...base} items={[]} />);
    expect(screen.getByText(/has been sent/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
  });

  it('summarises, and explains each state', () => {
    render(<SyncQueueList {...base} items={items} />);
    expect(screen.getByText('3 records not yet on the server, 1 failed.')).toBeTruthy();
    expect(screen.getByText(/refused it: 400 bad type/)).toBeTruthy();
    expect(screen.getByText(/Waits for B4 7 \(Fill \) to be fixed/)).toBeTruthy();
    expect(screen.getByText(/next sync/)).toBeTruthy();
  });

  it('offers Retry only on a failed record', () => {
    render(<SyncQueueList {...base} items={items} />);
    expect(within(screen.getByTestId('queue-item-c1')).queryByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(within(screen.getByTestId('queue-item-b1')).queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(within(screen.getByTestId('queue-item-f1')).queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('calls back with the record', async () => {
    const onRetry = vi.fn();
    const onDiscard = vi.fn();
    const onOpen = vi.fn();
    render(<SyncQueueList {...base} items={items} onRetry={onRetry} onDiscard={onDiscard} onOpen={onOpen} />);
    const row = within(screen.getByTestId('queue-item-c1'));
    await userEvent.click(row.getByRole('button', { name: 'Retry' }));
    await userEvent.click(row.getByRole('button', { name: 'Discard' }));
    await userEvent.click(row.getByRole('button', { name: 'Open' }));
    expect(onRetry).toHaveBeenCalledWith(items[0]);
    expect(onDiscard).toHaveBeenCalledWith(items[0]);
    expect(onOpen).toHaveBeenCalledWith(items[0]);
  });

  it('offline, Sync now is disabled and says they will go when back online', () => {
    render(<SyncQueueList {...base} items={items} offline canSync={false} />);
    expect(screen.getByRole('button', { name: 'Sync now' }).disabled).toBe(true);
    expect(screen.getByText(/back online/)).toBeTruthy();
  });

  // WP7: the kept sign-in expired. The queue stays; a button signs in.
  it('online without a real sign-in, says the queue is kept and offers Sign in', async () => {
    const onSignIn = vi.fn();
    render(<SyncQueueList {...base} items={items} canSync={false} onSignIn={onSignIn} />);
    expect(screen.getByText(/sign-in has expired/)).toBeTruthy();
    expect(screen.getByText(/kept until then/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalled();
  });

  // WP5: a number clash found after sync stays until dismissed.
  it('shows clash notices with Open and Dismiss, even with nothing queued', async () => {
    const onOpen = vi.fn();
    const onDismissNotice = vi.fn();
    const notice = { uuid: 'p1', message: 'Bag 9002 is already used in this trench (Pottery).', route: '/Bag/Pottery/p1' };
    render(<SyncQueueList {...base} items={[]} notices={[notice]} onOpen={onOpen} onDismissNotice={onDismissNotice} />);
    const row = within(screen.getByTestId('notice-p1'));
    expect(row.getByText(/Bag 9002 is already used/)).toBeTruthy();
    await userEvent.click(row.getByRole('button', { name: 'Open' }));
    await userEvent.click(row.getByRole('button', { name: 'Dismiss' }));
    expect(onOpen).toHaveBeenCalledWith({ route: '/Bag/Pottery/p1' });
    expect(onDismissNotice).toHaveBeenCalledWith(notice);
  });

  // A retry keeps its reason (WP8: photos stuck with no explanation).
  it('a waiting item says why its last try did not go through', () => {
    const waiting = [{ uuid: 'u1', kind: 'upload', label: 'IMG_1.HEIC (3.1 MB)', state: 'waiting', lastError: 'last try: 502 Bad Gateway' }];
    render(<SyncQueueList {...base} items={waiting} />);
    expect(screen.getByText('Will be sent with the next sync — last try: 502 Bad Gateway.')).toBeTruthy();
  });
});
