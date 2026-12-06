import React from 'react';
import { format, parseISO } from 'date-fns';
import ContextMap from 'components/sheets/excavation/map/ContextMap';
import CesiumMap from 'components/sheets/excavation/map/CesiumMap';
import TableDrawer from 'components/layout/TableDrawer';
import { colDef, standardColDef } from '@/helpers/renderers';
import { MapIcon } from 'components/LocalIcons';
import { FullPage, PageContent } from "components/layout/Sheets";
import { NavRight, menuDefs } from 'components/layout/NavMenu';
import PageHeader from 'components/layout/PageHeader';

// Right-side scroll menu lets the user jump between the 2D OpenLayers
// sheet (id="map") and the 3D Cesium sheet (id="cesium3d"). Both sheets
// share the layer-visibility store, so toggling layers in one is
// reflected in the other.
const rightMenuItems = [
  menuDefs.map,
  menuDefs.cesium3d,
];

// ── Geometry list columns (page-level TableDrawer) ───────────────────────────
// Mirrors the inline table inside ContextMap.jsx so users see the same
// information whether they're on a Context page or the global Map page.
// Selecting a row sets selRow in the shared store; ContextMap watches that
// and zooms / opens a popup on the matching feature.
const listColumns = [
  colDef.uuid,
  standardColDef('area', 'Area'),
  standardColDef('trench', 'Trench'),
  {
    field: 'context_asu',
    headerName: 'Context ⚹ ASU',
    flex: 1,
    sortable: true,
    valueGetter: (value, row) => {
      const asu = row?.asu_identifier;
      if (asu == null || asu === '') return row?.identifier ?? '?';
      return `${row?.identifier ?? '?'}⚹${asu}`;
    },
  },
  standardColDef('parent_type', 'Type'),
  standardColDef('geometry_type', 'Category', 2),
  standardColDef('geometry_description', 'Description', 3),
  {
    field: 'updated',
    headerName: 'Updated',
    flex: 2,
    sortable: true,
    valueGetter: (value, row) => {
      const raw = row?.updated_at;
      const who = row?.updated_by;
      const date = raw ? (() => { try { return format(parseISO(raw), 'dd/MMM/yyyy'); } catch { return ''; } })() : '';
      return [date, who].filter(Boolean).join(' · ');
    },
  },
];

/**
 * Full-screen Map module.
 *
 * Two sheets stacked under a shared header:
 *   - ContextMap in `globalMode` — OpenLayers (EPSG:32635), shows every
 *     geom_contexts row, all trenches, topo points and finds in the
 *     project. Its inline table is suppressed in this mode.
 *   - CesiumMap in `globalMode` — 3D globe with the same dataset,
 *     including the Ion photogrammetry tileset when configured.
 *
 * A page-level `TableDrawer` lists every geom_contexts row; clicking a
 * row sets `selRow` in the shared store, which ContextMap watches to
 * zoom in and open a popup on the matching feature.
 *
 * Both map sheets carry their own floating Layers panel
 * (`DataLayersPanel`) for turning individual data layers on/off;
 * visibility state is shared across both via the
 * `useMapLayerVisibility` zustand store.
 */
const FullMap = () => {
  return (
    <>
      <PageHeader
        IconComponent={MapIcon}
        title="Map"
      />
      <PageContent>
        <FullPage>
          <div
            id="map-sheet-wrap"
            style={{
              height: '100%',
              overflowY: 'auto',
              scrollSnapType: 'y mandatory',
              scrollbarWidth: 'none',
            }}
          >
            <div style={{ height: '100%', scrollSnapAlign: 'start', scrollSnapStop: 'always' }}>
              <ContextMap globalMode />
            </div>
            <div style={{ height: '100%', scrollSnapAlign: 'start', scrollSnapStop: 'always' }}>
              <CesiumMap globalMode />
            </div>
          </div>
        </FullPage>
      </PageContent>
      <NavRight menuItems={rightMenuItems} />
      <TableDrawer
        columns={listColumns}
        listTable="geom_contexts"
        viewTable
      />
    </>
  );
};

export default FullMap;
