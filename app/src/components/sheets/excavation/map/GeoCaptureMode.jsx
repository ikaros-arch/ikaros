/**
 * GeoCaptureMode.jsx
 *
 * Full-screen dialog for capturing GPS-assisted geometry in the field.
 * Designed for tablet / phone use: large touch targets, minimal chrome.
 *
 * Flow:
 *   1. Select geometry type (Point / Line / Polygon) in the top bar.
 *   2. Tap "Add vertex" to stamp the current GPS fix as a vertex.
 *      The point is shown live on the Cesium globe alongside the context's
 *      existing geometry for spatial reference.
 *   3. Tap "Finish" when done (min 1 / 2 / 3 vertices for point/line/polygon).
 *   4. Fill in the metadata form (geometry_type vocab, parent_type, description).
 *   5. Save → POSTed to api.edit_geometry → geometry appears in ContextMap / CesiumMap.
 *
 * Props
 *   open        — boolean
 *   onClose     — () => void
 *   onSaved     — () => void  called after successful save so parent reloads
 *   currData    — current context record (must have .uuid, .identifier)
 *   currentFix  — currently selected antenna Fix object, or null
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';

import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Dialog from '@mui/material/Dialog';
import IconButton from '@mui/material/IconButton';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';

import AddLocationAltIcon from '@mui/icons-material/AddLocationAlt';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import UndoIcon from '@mui/icons-material/Undo';

import { makeRequest } from 'services/query';
import { useStore } from '@/stores/store';
import {
  FIX_STATUS_COLORS,
  MIN_VERTICES,
  buildWkt,
  pathLengthM,
  inferParentType,
  useParentOptions,
  useGeometrySave,
  GeometryMetadataDialog,
} from './geometryEditShared';
import { GEOMETRY_SOURCE, deriveGeometrySource, sourceTermUuid } from 'helpers/geometrySource';

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function GeoCaptureMode({ open, onClose, onSaved, currData, currentFix }) {
  const terms = useStore(state => state.terms);

  const containerRef  = useRef(null);
  const viewerRef     = useRef(null);
  const cesiumRef     = useRef(null);
  const vtxEntityIds   = useRef([]);   // ids of vertex dot entities
  const lineEntityId   = useRef(null); // id of the preview polyline entity
  const gpsMarkerIdRef = useRef(null); // id of the GPS crosshair entity
  // Latest-ref pattern — keeps recentreOnGps stable without stale closures
  const currentFixRef  = useRef(currentFix);
  const isStaleRef     = useRef(false);

  const [geomMode, setGeomMode]     = useState('polygon');
  const [vertices, setVertices]     = useState([]);
  const [showMeta, setShowMeta]     = useState(false);
  const [pendingWkt, setPendingWkt] = useState('');
  const [meta, setMeta]             = useState({ geometry_type: '', parent_type: '', parent: '', description: '' });

  const parentOptions = useParentOptions(open, currData);

  const { saving, saveError, setSaveError, handleSave } = useGeometrySave({
    meta,
    geom: pendingWkt,
    geometrySource: sourceTermUuid(terms, deriveGeometrySource(vertices)),
    isEdit: false,
    uuid: undefined,
    onSaved: () => { onSaved?.(); },
    onClose: () => { setShowMeta(false); onClose(); },
  });

  // ── Fix freshness ─────────────────────────────────────────────────────
  const fixInfo  = currentFix?.fix;
  const fixAgeMs = currentFix?.receivedAt
    ? Date.now() - new Date(currentFix.receivedAt).getTime()
    : null;
  const isStale   = fixAgeMs !== null && fixAgeMs > 10000;
  const fixAgeSec = fixAgeMs !== null ? (fixAgeMs / 1000).toFixed(1) : null;
  const fixColor  = FIX_STATUS_COLORS[fixInfo?.status] || '#9e9e9e';

  // Keep latest-ref values current on every render
  currentFixRef.current = currentFix;
  isStaleRef.current    = isStale;

  // Can add a vertex: fix must be fresh; for Point mode only one vertex allowed
  const canAdd   = Boolean(currentFix?.utm) && !isStale &&
    (geomMode === 'point' ? vertices.length === 0 : true);
  const canFinish = vertices.length >= MIN_VERTICES[geomMode];

  // ── Init Cesium viewer when dialog opens ──────────────────────────────
  useEffect(() => {
    if (!open) {
      // Destroy viewer and reset state when dialog closes
      if (viewerRef.current && !viewerRef.current.isDestroyed()) {
        viewerRef.current.destroy();
      }
      viewerRef.current     = null;
      cesiumRef.current     = null;
      vtxEntityIds.current   = [];
      lineEntityId.current   = null;
      gpsMarkerIdRef.current = null;
      setVertices([]);
      setShowMeta(false);
      setPendingWkt('');
      setSaveError(null);
      setMeta({ geometry_type: '', parent_type: '', parent: '', description: '' });
      return;
    }

    // Small delay so the Dialog's DOM is fully painted before Cesium touches it
    const handle = setTimeout(() => {
      if (!containerRef.current || viewerRef.current) return;

      import('cesium').then(async Cesium => {
        if (!containerRef.current) return;
        import('cesium/Build/Cesium/Widgets/widgets.css');

        cesiumRef.current = Cesium;
        Cesium.Ion.defaultAccessToken = import.meta.env.VITE_CESIUM_ION_TOKEN || '';

        const viewer = new Cesium.Viewer(containerRef.current, {
          baseLayerPicker:       false,
          geocoder:              false,
          homeButton:            false,
          sceneModePicker:       false,
          navigationHelpButton:  false,
          animation:             false,
          timeline:              false,
          fullscreenButton:      false,
          vrButton:              false,
          requestRenderMode:     true,
          maximumRenderTimeChange: Infinity,
        });
        viewerRef.current = viewer;

        // Remove default imagery layer (Bing, needs token) and add OSM
        viewer.imageryLayers.removeAll();
        viewer.imageryLayers.addImageryProvider(
          new Cesium.UrlTemplateImageryProvider({
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            credit: '\u00a9 OpenStreetMap contributors',
            maximumLevel: 19,
          })
        );

        // Load existing context geometries as grey reference
        if (!currData?.uuid) return;
        makeRequest('get',
          `geom_contexts?context_uuid=eq.${currData.uuid}&select=uuid,geom_4326,geometry_type`,
          {}, {}
        ).then(rows => {
          rows.forEach(row => {
            if (!row.geom_4326) return;
            const { type, coordinates } = row.geom_4326;
            const grey = Cesium.Color.fromCssColorString('#9e9e9e').withAlpha(0.6);
            const mat  = new Cesium.ColorMaterialProperty(grey);

            const addRefLine = (coords, suffix) =>
              viewer.entities.add({
                id: `ref_${row.uuid}${suffix}`,
                polyline: { positions: Cesium.Cartesian3.fromDegreesArrayHeights(coords.flat()), width: 1.5, material: mat },
              });
            const addRefPoint = (coord, suffix) =>
              viewer.entities.add({
                id: `ref_${row.uuid}${suffix}`,
                position: Cesium.Cartesian3.fromDegrees(coord[0], coord[1], coord[2] || 0),
                point: { pixelSize: 6, color: grey },
              });

            if (type === 'Point')           addRefPoint(coordinates, '_p');
            else if (type === 'MultiPoint') coordinates.forEach((c, i) => addRefPoint(c, `_p${i}`));
            else if (type === 'LineString') addRefLine(coordinates, '_l');
            else if (type === 'MultiLineString') coordinates.forEach((l, i) => addRefLine(l, `_l${i}`));
            else if (type === 'Polygon')    coordinates.forEach((r, i) => addRefLine(r, `_r${i}`));
            else if (type === 'MultiPolygon') coordinates.forEach((poly, pi) =>
              poly.forEach((ring, ri) => addRefLine(ring, `_p${pi}r${ri}`))
            );
          });

          const refEntities = viewer.entities.values.filter(e => e.id.startsWith('ref_'));
          if (refEntities.length > 0) {
            viewer.flyTo(refEntities, {
              offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-55), 0),
            }).catch(() => {});
          }
          viewer.scene.requestRender();
        }).catch(() => {});
      });
    }, 150);

    return () => clearTimeout(handle);
  }, [open, currData?.uuid]);

  // ── Stable callback to centre the camera on the current GPS position ────────
  const recentreOnGps = useCallback(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;
    if (!currentFixRef.current?.llh || isStaleRef.current) return;
    const { lon, lat, altMsl } = currentFixRef.current.llh;
    const target = Cesium.Cartesian3.fromDegrees(lon, lat, altMsl ?? 0);
    viewer.camera.lookAt(
      target,
      new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(0),    // north-up
        Cesium.Math.toRadians(-55),  // ~55° down
        25,                          // 25 m from target
      ),
    );
    viewer.scene.requestRender();
  }, []); // stable — reads only from refs

  // ── Centre camera once when dialog opens ─────────────────────────────────
  useEffect(() => {
    if (open) recentreOnGps();
  }, [open, recentreOnGps]);

  // ── Update GPS crosshair position on every fix ────────────────────────────
  useEffect(() => {
    if (!open) return;
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;
    if (!currentFix?.llh || isStale) return;
    const { lon, lat, altMsl } = currentFix.llh;
    const target = Cesium.Cartesian3.fromDegrees(lon, lat, altMsl ?? 0);

    // Draw a crosshair at the GPS position using a canvas billboard.
    // Use the fix-quality colour so the ring changes with RTK status.
    const canvas = document.createElement('canvas');
    canvas.width  = 44;
    canvas.height = 44;
    const ctx = canvas.getContext('2d');
    const cx = 22, cy = 22, r = 8, arm = 18;
    // Dark halo for contrast on bright backgrounds
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(cx, cy - arm); ctx.lineTo(cx, cy + arm); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - arm, cy); ctx.lineTo(cx + arm, cy); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    // Coloured foreground lines
    ctx.strokeStyle = fixColor;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, cy - arm); ctx.lineTo(cx, cy + arm); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - arm, cy); ctx.lineTo(cx + arm, cy); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();

    // Remove previous marker and add the updated one
    if (gpsMarkerIdRef.current) viewer.entities.removeById(gpsMarkerIdRef.current);
    viewer.entities.add({
      id: 'gps_crosshair',
      position: target,
      billboard: {
        image:                   canvas,
        width:                   44,
        height:                  44,
        verticalOrigin:          Cesium.VerticalOrigin.CENTER,
        horizontalOrigin:        Cesium.HorizontalOrigin.CENTER,
        disableDepthTestDistance: Number.POSITIVE_INFINITY, // never occluded
      },
    });
    gpsMarkerIdRef.current = 'gps_crosshair';

    viewer.scene.requestRender();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFix?.receivedAt, open]);

  // ── Update vertex entities and preview line whenever vertices change ───
  useEffect(() => {
    const viewer = viewerRef.current;
    const Cesium = cesiumRef.current;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;

    // Remove previous vertex entities
    vtxEntityIds.current.forEach(id => viewer.entities.removeById(id));
    vtxEntityIds.current = [];
    if (lineEntityId.current) {
      viewer.entities.removeById(lineEntityId.current);
      lineEntityId.current = null;
    }

    if (vertices.length === 0) {
      viewer.scene.requestRender();
      return;
    }

    // Draw numbered vertex dots
    vertices.forEach((v, i) => {
      const id = `vtx_${i}`;
      viewer.entities.add({
        id,
        position: Cesium.Cartesian3.fromDegrees(v.lon, v.lat, v.z),
        point: {
          pixelSize: 16,
          color: Cesium.Color.fromCssColorString('#f44336'),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: String(i + 1),
          font: 'bold 12px sans-serif',
          pixelOffset: new Cesium.Cartesian2(0, -26),
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      vtxEntityIds.current.push(id);
    });

    // Draw preview polyline (and closing edge for polygon)
    if (vertices.length >= 2) {
      const positions = vertices.map(v => Cesium.Cartesian3.fromDegrees(v.lon, v.lat, v.z));
      if (geomMode === 'polygon') {
        positions.push(Cesium.Cartesian3.fromDegrees(vertices[0].lon, vertices[0].lat, vertices[0].z));
      }
      viewer.entities.add({
        id: 'preview_line',
        polyline: {
          positions,
          width: 2,
          material: new Cesium.ColorMaterialProperty(
            Cesium.Color.fromCssColorString('#f44336').withAlpha(0.85)
          ),
          clampToGround: false,
        },
      });
      lineEntityId.current = 'preview_line';
    }

    viewer.scene.requestRender();
  }, [vertices, geomMode]);

  // ── Handlers ──────────────────────────────────────────────────────────
  const handleAddVertex = useCallback(() => {
    if (!canAdd || !currentFix) return;
    const { utm, llh, fix: fi } = currentFix;
    setVertices(prev => [
      ...prev,
      {
        x:      utm.x,
        y:      utm.y,
        z:      llh.altMsl,
        lon:    llh.lon,
        lat:    llh.lat,
        sigmaE: utm.sigmaE ?? null,
        sigmaN: utm.sigmaN ?? null,
        status: fi?.status ?? null,
        src:    GEOMETRY_SOURCE.GNSS,
      },
    ]);
  }, [canAdd, currentFix]);

  const handleUndo = useCallback(() => {
    setVertices(prev => prev.slice(0, -1));
  }, []);

  const handleFinish = useCallback(() => {
    if (!canFinish) return;
    setPendingWkt(buildWkt(geomMode, vertices));
    setShowMeta(true);
  }, [canFinish, geomMode, vertices]);

  const handleModeChange = useCallback((_, newMode) => {
    if (!newMode) return;
    setGeomMode(newMode);
    setVertices([]);
  }, []);

  // ── Default parent to current context when dialog opens ──────────────────────
  useEffect(() => {
    if (!open || !currData?.uuid) return;
    setMeta(m => ({ ...m, parent: currData.uuid }));
  }, [open, currData?.uuid]);
  // ── Auto-populate parent_type from context type ──────────────────────────────
  useEffect(() => {
    if (!open || !currData?.context_type) return;
    const inferred = inferParentType(currData.context_type, terms);
    if (inferred) {
      setMeta(m => ({ ...m, parent_type: inferred }));
    }
  }, [open, terms, currData?.context_type]);

  // Summary for metadata dialog
  const vertexSummary = (() => {
    const n = vertices.length;
    if (geomMode === 'point') return '1 point';
    const len = pathLengthM(vertices);
    return `${n} vertices · ${len.toFixed(1)} m`;
  })();

  // Vertex count progress label
  const min = MIN_VERTICES[geomMode];
  const progressLabel = vertices.length >= min
    ? `${vertices.length} pt${vertices.length !== 1 ? 's' : ''} ✓`
    : `${vertices.length} / ${min} pts`;

  return (
    <>
      <Dialog
        fullScreen
        open={open}
        onClose={onClose}
        // Render above the main CesiumMap's popover etc.
        sx={{ zIndex: theme => theme.zIndex.modal + 10 }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', bgcolor: '#000' }}>

          {/* ── Top bar ──────────────────────────────────────────────── */}
          <AppBar position="static" color="default" elevation={0} sx={{ flexShrink: 0 }}>
            <Toolbar variant="dense" sx={{ gap: 1, minHeight: 52 }}>
              <IconButton edge="start" onClick={onClose} size="small" title="Cancel">
                <CloseIcon />
              </IconButton>
              <Typography variant="subtitle2" noWrap sx={{ flexGrow: 1, minWidth: 0 }}>
                {currData?.context_label ?? currData?.identifier ?? 'New geometry'}
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={geomMode}
                onChange={handleModeChange}
                sx={{ '& .MuiToggleButton-root': { px: 1.5, py: 0.5 } }}
              >
                <ToggleButton value="point"   aria-label="Point">Point</ToggleButton>
                <ToggleButton value="line"    aria-label="Line">Line</ToggleButton>
                <ToggleButton value="polygon" aria-label="Polygon">Polygon</ToggleButton>
              </ToggleButtonGroup>
            </Toolbar>
          </AppBar>

          {/* ── Cesium globe ─────────────────────────────────────────── */}
          <Box ref={containerRef} sx={{ flexGrow: 1, minHeight: 0 }} />

          {/* ── GPS status strip ─────────────────────────────────────── */}
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5,
            bgcolor: 'background.paper', flexWrap: 'nowrap', flexShrink: 0,
            borderTop: '1px solid', borderColor: 'divider',
          }}>
            {/* GPS info — takes all available space */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
              {currentFix ? (
                <>
                  <Chip
                    size="small"
                    label={fixInfo?.status ?? '?'}
                    sx={{ bgcolor: isStale ? '#9e9e9e' : fixColor, color: '#fff', fontSize: '0.7rem' }}
                  />
                  <Typography variant="caption" sx={{
                    fontFamily: 'monospace',
                    color: isStale ? '#f44336' : 'text.secondary',
                    fontWeight: isStale ? 'bold' : 'normal',
                  }}>
                    {isStale ? `STALE ${fixAgeSec}s` : `${fixAgeSec}s`}
                  </Typography>
                  {currentFix.accuracy?.source === 'GST' && currentFix.utm?.sigmaE != null && (
                    <Typography variant="caption" sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>
                      σE±{currentFix.utm.sigmaE.toFixed(3)} σN±{currentFix.utm.sigmaN?.toFixed(3)}
                    </Typography>
                  )}
                  <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                    {currentFix.utm?.x.toFixed(1)} E / {currentFix.utm?.y.toFixed(1)} N
                  </Typography>
                </>
              ) : (
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  No GPS fix
                </Typography>
              )}
            </Box>
            {/* Re-centre button */}
            <IconButton
              size="small"
              onClick={recentreOnGps}
              disabled={!currentFix?.llh || isStale}
              title="Re-centre on GPS"
            >
              <MyLocationIcon fontSize="small" />
            </IconButton>
            <Chip
              size="small"
              label={progressLabel}
              color={vertices.length >= min ? 'success' : 'default'}
              sx={{ fontSize: '0.7rem' }}
            />
          </Box>

          {/* ── Action bar (large touch targets) ─────────────────────── */}
          <Box sx={{
            display: 'flex', gap: 1, px: 1.5, py: 1.5,
            bgcolor: 'background.paper', flexShrink: 0,
          }}>
            <Button
              variant="outlined"
              color="inherit"
              startIcon={<UndoIcon />}
              onClick={handleUndo}
              disabled={vertices.length === 0}
              sx={{ flex: 1, py: 1.5, fontSize: '0.9rem' }}
            >
              Undo
            </Button>
            <Button
              variant="contained"
              color={isStale ? 'inherit' : 'primary'}
              startIcon={<AddLocationAltIcon />}
              onClick={handleAddVertex}
              disabled={!canAdd}
              sx={{ flex: 2, py: 1.5, fontSize: '0.9rem', fontWeight: 'bold' }}
            >
              {geomMode === 'point' ? 'Capture point' : 'Add vertex'}
            </Button>
            <Button
              variant="contained"
              color="success"
              startIcon={<CheckIcon />}
              onClick={handleFinish}
              disabled={!canFinish}
              sx={{ flex: 1, py: 1.5, fontSize: '0.9rem' }}
            >
              Finish
            </Button>
          </Box>
        </Box>
      </Dialog>

      {/* ── Metadata dialog (shared with OL editor) ─────────────────────── */}
      <GeometryMetadataDialog
        open={showMeta}
        onBack={() => setShowMeta(false)}
        onSave={handleSave}
        saving={saving}
        saveError={saveError}
        setSaveError={setSaveError}
        meta={meta}
        setMeta={setMeta}
        parentOptions={parentOptions}
        summaryChips={[
          { label: geomMode },
          { label: vertexSummary },
          ...(vertices[0]?.status ? [{
            label: `Fix: ${vertices[0].status}`,
            color: FIX_STATUS_COLORS[vertices[0].status] || '#9e9e9e',
          }] : []),
          ...(vertices[0]?.sigmaE != null ? [{
            label: `σE±${vertices[0].sigmaE.toFixed(3)}m`,
            variant: 'outlined',
          }] : []),
        ]}
      />
    </>
  );
}
