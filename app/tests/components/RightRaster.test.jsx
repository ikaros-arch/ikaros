/**
 * #84: the raster record's right pane hands the map the page's edit right,
 * which is what decides whether the crop tool is offered.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const access = { canEdit: true };
vi.mock('hooks/useMenuAccess', () => ({ useMenuAccess: () => access }));
vi.mock('components/layout/NavMenu', () => ({ menuDefs: { map: { id: 'map' }, audit: { id: 'audit' } } }));
vi.mock('components/layout/Sheets', () => ({
  RightStack: ({ children }) => <div>{children}</div>,
  LazySheet: ({ children }) => <div>{children}</div>,
}));
vi.mock('components/sheets/excavation/Audit', () => ({ default: () => null }));
const mapProps = vi.fn();
vi.mock('components/sheets/excavation/map/RasterMap', () => ({ default: (props) => { mapProps(props); return null; } }));

import RightRaster from '../../src/components/sheets/excavation/media/RightRaster';

const UUID = '2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e';

describe('RightRaster', () => {
  it('lets someone who may edit rasters crop, and nobody else', () => {
    access.canEdit = true;
    render(<RightRaster currData={{ uuid: UUID }} />);
    expect(mapProps).toHaveBeenLastCalledWith({ uuid: UUID, canEdit: true });
    access.canEdit = false;
    render(<RightRaster currData={{ uuid: UUID }} />);
    expect(mapProps).toHaveBeenLastCalledWith({ uuid: UUID, canEdit: false });
  });
});
