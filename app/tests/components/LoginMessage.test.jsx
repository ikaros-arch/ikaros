import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

// The access contact comes from the deployment's .env, not the code (#117).
const state = { env: { accessContactName: '', accessContactEmail: '' } };
vi.mock('stores/store', () => ({ useStore: (sel) => sel(state) }));
vi.mock('helpers/authHelpers', () => ({ signOutHere: vi.fn() }));

import { NoRole } from '../../src/components/LoginMessage';

const withContact = (accessContactName, accessContactEmail) => {
  state.env = { accessContactName, accessContactEmail };
};

describe('NoRole access contact', () => {
  beforeEach(() => cleanup());

  it('links the configured name to the configured email', () => {
    withContact('Site Admin', 'admin@example.org');
    render(<NoRole keycloak={{}} />);
    const link = screen.getByRole('link', { name: 'Site Admin' });
    expect(link.getAttribute('href')).toBe('mailto:admin@example.org');
  });

  it('shows the address itself when only an email is set', () => {
    withContact('', 'admin@example.org');
    render(<NoRole keycloak={{}} />);
    expect(screen.getByRole('link', { name: 'admin@example.org' })).toBeTruthy();
  });

  it('names the contact without a link when only a name is set', () => {
    withContact('Site Admin', '');
    render(<NoRole keycloak={{}} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/contact Site Admin to get access/)).toBeTruthy();
  });

  it('falls back to a generic message with no contact configured', () => {
    withContact('', '');
    render(<NoRole keycloak={{}} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/contact your project administrator to get access/)).toBeTruthy();
  });
});
