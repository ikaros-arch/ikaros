/**
 * NewTrench's project (#118): the Data scope's project, else the only project
 * in the database, else empty for the user to pick. It used to fall back to a
 * fixed Keros project uuid, which exists in no other database.
 *
 * The inputs, stepper, date picker and map are stand-ins: what is tested is
 * the value the form holds for `project` and that a Project picker is shown.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const state = { projects: [], areas: [], terms: { context_status: [] }, actors: [], activeActor: null };
let scope = {};

vi.mock('@/stores/store', () => ({ useStore: (sel) => sel(state) }));
vi.mock('services/scopeFilter', () => ({ scopeDefaults: () => scope }));
vi.mock('services/query', () => ({ makeRequest: vi.fn() }));
vi.mock('hooks/getData', () => ({ useExcavationData: () => vi.fn() }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@mui/x-date-pickers/DatePicker', () => ({ DatePicker: () => null }));
vi.mock('components/sheets/excavation/map/AddGeomMap', () => ({ default: () => null }));
vi.mock('components/layout/Sheets', () => ({ NewDataEntry: ({ children }) => <div>{children}</div> }));
vi.mock('components/FullScreenStepper', () => ({
  default: ({ steps }) => <div>{steps[0].content()}</div>,
}));
vi.mock('components/input/InputFields', () => ({
  InputText: () => null,
  ToggleButtons: () => null,
  SingleSelect: ({ name, label, currData }) => (
    <output data-testid={name} aria-label={label}>{currData?.[name] ?? ''}</output>
  ),
}));

import NewTrench from '../../src/components/NewTrench';

const project = () => screen.getByTestId('project');

describe('NewTrench project (#118)', () => {
  beforeEach(() => {
    cleanup();
    scope = {};
    state.projects = [];
  });

  it('shows a Project picker', () => {
    render(<NewTrench />);
    expect(project().getAttribute('aria-label')).toBe('Project');
  });

  it('leaves the project empty when there are several to choose from', () => {
    state.projects = [{ uuid: 'p-1', title: 'A' }, { uuid: 'p-2', title: 'B' }];
    render(<NewTrench />);
    expect(project().textContent).toBe('');
  });

  it('takes the only project in the database', () => {
    state.projects = [{ uuid: 'p-1', title: 'A' }];
    render(<NewTrench />);
    expect(project().textContent).toBe('p-1');
  });

  it('takes the Data scope project', () => {
    scope = { project: 'p-2' };
    state.projects = [{ uuid: 'p-1', title: 'A' }, { uuid: 'p-2', title: 'B' }];
    render(<NewTrench />);
    expect(project().textContent).toBe('p-2');
  });

  it('fills the default in once projects load after the form opened', () => {
    const { rerender } = render(<NewTrench />);
    expect(project().textContent).toBe('');
    state.projects = [{ uuid: 'p-1', title: 'A' }];
    rerender(<NewTrench />);
    expect(project().textContent).toBe('p-1');
  });
});
