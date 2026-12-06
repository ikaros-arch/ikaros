/**
 * useTypeRedirect: `/<page>/<uuid>` opens the record under its category
 * (#60). Brought back for Bag and Analysis, where it had been switched off
 * since May 2025, so it is tested through a real router: the URL must be
 * replaced (Back must not land on the bare uuid and redirect again), and a
 * record with nowhere to go must reach onNotFound rather than loop.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTypeRedirect } from '../../src/hooks/useTypeRedirect';

const ID = 'fd804e77-6fd1-4e92-8e62-1534652422fe';
const CONFIGS = [{ type: 'Pottery' }, { type: 'Animal Bone' }, { type: 'Uncategorised' }];

const Page = (props) => {
  const { type } = useParams();
  useTypeRedirect({ type, page: 'Bag', configs: CONFIGS, ...props });
  return null;
};

// Outside <Routes>, so it shows the URL whichever route matched, and hands
// the test a navigate() for pressing Back.
let navigate;
const Where = () => {
  navigate = useNavigate();
  return <div data-testid="where">{useLocation().pathname}</div>;
};

const renderAt = (url, props) => render(
  <MemoryRouter initialEntries={['/Trench', url]} initialIndex={1}>
    <Where />
    <Routes>
      <Route path="/Bag" element={<Page {...props} />}>
        <Route path=":type" element={<Page {...props} />}>
          <Route path=":id" element={<Page {...props} />} />
        </Route>
      </Route>
      <Route path="*" element={<div />} />
    </Routes>
  </MemoryRouter>,
);

const where = () => screen.getByTestId('where').textContent;

describe('useTypeRedirect', () => {
  it('replaces /Bag/<uuid> with the category page', async () => {
    const lookup = vi.fn(async () => ({ category: 'Animal bone' }));
    renderAt(`/Bag/${ID}`, { lookup });
    await waitFor(() => expect(where()).toBe(`/Bag/AnimalBone/${ID}`));
    expect(lookup).toHaveBeenCalledWith(ID);
    // Replaced, not pushed: Back returns to where the link was followed
    // from, not to the bare uuid (which would redirect straight back).
    act(() => navigate(-1));
    expect(where()).toBe('/Trench');
  });

  it('opens a bag with no category in the fallback page', async () => {
    renderAt(`/Bag/${ID}`, { lookup: async () => ({ category: null }), fallbackCategory: 'Uncategorised' });
    await waitFor(() => expect(where()).toBe(`/Bag/Uncategorised/${ID}`));
  });

  it('calls onNotFound, and stays put, when there is no such record', async () => {
    const onNotFound = vi.fn();
    renderAt(`/Bag/${ID}`, { lookup: async () => undefined, fallbackCategory: 'Uncategorised', onNotFound });
    await waitFor(() => expect(onNotFound).toHaveBeenCalledTimes(1));
    expect(where()).toBe(`/Bag/${ID}`);
  });

  it('treats a failed lookup as not found', async () => {
    const onNotFound = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderAt(`/Bag/${ID}`, { lookup: async () => { throw new Error('offline'); }, onNotFound });
    await waitFor(() => expect(onNotFound).toHaveBeenCalledTimes(1));
    error.mockRestore();
  });

  it('does nothing on a normal category route', async () => {
    const lookup = vi.fn();
    renderAt(`/Bag/Pottery/${ID}`, { lookup });
    await new Promise((r) => setTimeout(r, 20));
    expect(lookup).not.toHaveBeenCalled();
    expect(where()).toBe(`/Bag/Pottery/${ID}`);
  });
});
