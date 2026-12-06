import React, { useEffect, useMemo, useState, useRef } from 'react';
import {
  Annotorious,
  OpenSeadragonAnnotator,
  OpenSeadragonViewer,
  OpenSeadragonAnnotationPopup,
  OpenSeadragonHoverTooltip,
  UserSelectAction,
  useAnnotator,
  useViewer,
} from '@annotorious/react';
import '@annotorious/react/annotorious-react.css';
import Box from '@mui/material/Box';
import Tooltip from '@mui/material/Tooltip';
import IconButton from '@mui/material/IconButton';
import Divider from '@mui/material/Divider';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import CropDinIcon from '@mui/icons-material/CropDin';
import TimelineIcon from '@mui/icons-material/Timeline';
import EditIcon from '@mui/icons-material/Edit';
import TextFieldsIcon from '@mui/icons-material/TextFields';
import OpenWithIcon from '@mui/icons-material/OpenWith';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import HomeIcon from '@mui/icons-material/Home';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import AnnotationPopup from './AnnotationPopup';
import AnnotationTooltip from './AnnotationTooltip';

/**
 * AnnotationImage — IIIF deep-zoom viewer with Annotorious overlay.
 *
 * Wraps `@annotorious/react`'s OpenSeadragon bindings. The viewer is
 * given a fixed CSS height so OpenSeadragon has something to measure
 * (without an explicit height the canvas paints nothing).
 *
 * Annotation sync lives in a small inner component so that
 * `useAnnotator()` runs *under* `<OpenSeadragonAnnotator>` and returns a
 * real annotator instance instead of `null`.
 *
 * Props
 * -----
 * src         : IIIF info.json URL (`tileSources`).
 * annotations : optional array of W3C annotations to load.
 * onChange    : optional callback fired with the full annotation list
 *               whenever the user creates / updates / deletes one.
 * rotation    : initial degrees (0/90/180/270).
 * height      : CSS height for the viewer container.
 * showToolbar : show the pan/rectangle/polygon toolbar (default true).
 * showPopup   : show the label/comment popup on click (default true).
 * creator     : { id, name } — attached to every annotation as its W3C
 *               creator. Pass `activeActor` (uuid + name) so saved
 *               annotations are attributed to the logged-in user
 *               instead of an anonymous Annotorious guest.
 * tagOptions  : optional array of `{ value, label }` for a controlled
 *               vocabulary tag dropdown in the annotation popup.
 */
const AnnotationSync = ({ annotations, onChange }) => {
  const anno = useAnnotator();

  // Push incoming annotations into the annotator. The second arg
  // (`replace=true`) clears anything Annotorious had cached.
  useEffect(() => {
    if (!anno || !annotations) return;
    try {
      anno.setAnnotations(annotations, true);
    } catch (err) {
      console.warn('AnnotationImage: failed to set annotations', err);
    }
  }, [anno, annotations]);

  // Subscribe to annotator events and emit the full list to the parent.
  useEffect(() => {
    if (!anno || !onChange) return;
    const emit = () => onChange(anno.getAnnotations());
    anno.on('createAnnotation', emit);
    anno.on('updateAnnotation', emit);
    anno.on('deleteAnnotation', emit);
    return () => {
      anno.off('createAnnotation', emit);
      anno.off('updateAnnotation', emit);
      anno.off('deleteAnnotation', emit);
    };
  }, [anno, onChange]);

  return null;
};

/**
 * ViewerControls — custom MUI toolbar replacing OSD's native button row.
 *
 * Lives *inside* `<OpenSeadragonAnnotator>` so `useViewer()` can grab
 * the underlying OpenSeadragon viewer instance and drive zoom / home /
 * fullscreen actions directly. Also hosts the pan-vs-draw toggle.
 *
 * The draw-tool group is only rendered while `editable` is true. Inside
 * edit mode the four tool values are:
 *
 *  - `null`        → select an annotation to label / tag (popup only).
 *  - `'move'`      → select to move / resize / reshape an existing
 *                    annotation. Drawing of new shapes is disabled.
 *  - `'rectangle'` → draw a new rectangle.
 *  - `'polygon'`   → draw a new polygon.
 *
 * In view mode the canvas is purely select-only (no popup, no shape
 * editing) so clicks on existing annotations cannot mutate them.
 */
const ViewerControls = ({ editable, setEditable, tool, setTool, hostRef }) => {
  const viewer = useViewer();

  // Disable OSD's mouse drag-to-pan whenever we're in a drawing tool, so
  // dragging cleanly creates the shape rather than fighting the panner.
  // The move/resize tool also benefits from no-pan so dragging vertices
  // doesn't accidentally pan the viewport. Re-enable for the
  // select/label tool (tool === null) and outside of edit mode.
  useEffect(() => {
    if (!viewer) return;
    const dragInteractsWithShape = tool !== null;
    viewer.gestureSettingsMouse.dragToPan = !dragInteractsWithShape;
  }, [viewer, tool]);

  // Diagnostics for blank or scrambled viewers on the iPad (2026-10-11).
  // The IIIF server was ruled out — its tiles stitch back into the full
  // image exactly — so the viewer has to say what it is doing: which drawer
  // it actually got (canvas is expected on iOS; a fallback to 'html' would
  // mean the canvas was refused, e.g. under iOS canvas-memory pressure), and
  // any image or tile it failed to load. Read in the Safari console.
  useEffect(() => {
    if (!viewer) return undefined;
    const onOpen = () => {
      // eslint-disable-next-line no-console
      console.info('IIIF viewer opened:', {
        drawer: viewer.drawer?.getType?.(),
        size: viewer.container ? [viewer.container.clientWidth, viewer.container.clientHeight] : null,
        dpr: window.devicePixelRatio,
        source: viewer.world?.getItemAt(0)?.source?.id ?? null,
      });
    };
    const onOpenFailed = (e) => console.warn('IIIF viewer could not open:', e?.message, e?.source); // eslint-disable-line no-console
    const onTileFailed = (e) => console.warn('IIIF tile failed:', e?.message, e?.tile?.getUrl?.()); // eslint-disable-line no-console
    viewer.addHandler('open', onOpen);
    viewer.addHandler('open-failed', onOpenFailed);
    viewer.addHandler('tile-load-failed', onTileFailed);
    if (viewer.world?.getItemCount?.()) onOpen();
    return () => {
      viewer.removeHandler('open', onOpen);
      viewer.removeHandler('open-failed', onOpenFailed);
      viewer.removeHandler('tile-load-failed', onTileFailed);
    };
  }, [viewer]);

  const zoomBy = (factor) => {
    if (!viewer) return;
    viewer.viewport.zoomBy(factor);
    viewer.viewport.applyConstraints();
  };

  const goHome = () => {
    if (!viewer) return;
    viewer.viewport.goHome();
  };

  const toggleFullscreen = () => {
    // Read the host element lazily — `hostRef.current` is null at the
    // time the parent renders, so we must follow the ref each click.
    const host = hostRef?.current;
    if (!host) return;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (host.requestFullscreen) {
      host.requestFullscreen();
    }
  };

  const tbSx = {
    bgcolor: 'background.paper',
    borderRadius: 1,
    boxShadow: 1,
    '& .MuiToggleButton-root, & .MuiIconButton-root': { px: 1, py: 0.5 },
  };

  return (
    <Box
      sx={{
        position: 'absolute',
        top: 8,
        left: 8,
        display: 'flex',
        gap: 1,
        // Float above OSD canvas; pointer-events on children only.
        pointerEvents: 'none',
        '& > *': { pointerEvents: 'auto' },
      }}
    >
      <ToggleButtonGroup
        size="small"
        exclusive
        value={editable ? 'edit' : null}
        onChange={(_e, next) => setEditable(next === 'edit')}
        sx={tbSx}
      >
        <ToggleButton value="edit" aria-label="Toggle edit mode">
          <Tooltip title={editable ? 'Exit edit mode' : 'Edit annotations'}>
            <EditIcon fontSize="small" />
          </Tooltip>
        </ToggleButton>
      </ToggleButtonGroup>
      {editable && (
        <ToggleButtonGroup
          size="small"
          exclusive
          value={tool}
          onChange={(_e, next) => setTool(next)}
          sx={tbSx}
        >
          <ToggleButton value={null} aria-label="Select / label">
            <Tooltip title="Select an annotation to label / tag"><TextFieldsIcon fontSize="small" /></Tooltip>
          </ToggleButton>
          <ToggleButton value="move" aria-label="Move / resize">
            <Tooltip title="Move / resize / reshape"><OpenWithIcon fontSize="small" /></Tooltip>
          </ToggleButton>
          <ToggleButton value="rectangle" aria-label="Draw rectangle">
            <Tooltip title="Draw rectangle"><CropDinIcon fontSize="small" /></Tooltip>
          </ToggleButton>
          <ToggleButton value="polygon" aria-label="Draw polygon">
            <Tooltip title="Draw polygon"><TimelineIcon fontSize="small" /></Tooltip>
          </ToggleButton>
        </ToggleButtonGroup>
      )}
      <Box sx={{ ...tbSx, display: 'flex', alignItems: 'center' }}>
        <Tooltip title="Zoom in">
          <IconButton size="small" onClick={() => zoomBy(1.4)} aria-label="Zoom in">
            <ZoomInIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Zoom out">
          <IconButton size="small" onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out">
            <ZoomOutIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Divider orientation="vertical" flexItem sx={{ my: 0.5 }} />
        <Tooltip title="Reset view">
          <IconButton size="small" onClick={goHome} aria-label="Reset view">
            <HomeIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Fullscreen">
          <IconButton size="small" onClick={toggleFullscreen} aria-label="Fullscreen">
            <FullscreenIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
};

export default function AnnotationImage({
  src,
  annotations,
  onChange,
  rotation = 0,
  height = 480,
  showToolbar = true,
  showPopup = true,
  creator = null,
  tagOptions = null,
}) {
  // Internal selected drawing tool. `null` means pan/zoom only.
  const [tool, setTool] = useState(null);
  // Edit mode gates drawing entirely: when off, the draw-tool buttons
  // are hidden and `drawingEnabled` is false, so clicks on the canvas
  // select existing annotations instead of starting a new shape.
  const [editable, setEditable] = useState(false);

  // Reset the drawing tool whenever the user leaves edit mode so
  // re-entering doesn't resurrect a stale shape selection.
  useEffect(() => {
    if (!editable) setTool(null);
  }, [editable]);
  // Wrapper ref so the fullscreen button can request fullscreen on the
  // viewer + toolbar together.
  const hostRef = useRef(null);

  // Annotorious wants `{ id, name, isGuest? }`. We only set `user` when
  // we have an actor uuid — otherwise let Annotorious create its anon
  // guest, so unauthenticated viewers don't blow up.
  const annotoriousUser = useMemo(() => {
    if (!creator?.id) return undefined;
    return { id: creator.id, name: creator.name || creator.id };
  }, [creator?.id, creator?.name]);

  const options = useMemo(() => {
    if (!src) return null;
    return {
      tileSources: src,
      // We render our own MUI controls (see ViewerControls below) so we
      // disable OSD's native button strip entirely.
      showNavigationControl: false,
      degrees: rotation,
      crossOriginPolicy: 'Anonymous',
      // Click-to-zoom and double-click-to-zoom interfere with selecting
      // existing annotations and with finishing a polygon by clicking;
      // users have explicit zoom buttons + scroll/pinch instead.
      gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: false },
      gestureSettingsTouch: { pinchRotate: true, clickToZoom: false, dblClickToZoom: false },
    };
  }, [src, rotation]);

  if (!options) {
    return (
      <Box sx={{ height, display: 'grid', placeItems: 'center', bgcolor: 'grey.100' }}>
        No image
      </Box>
    );
  }

  // Subtle translucent-white style: visible enough to see the shape on a
  // photo without overpowering it. Hover/select pull it slightly
  // brighter so the active shape stands out.
  const style = (_annotation, state) => ({
    fill: '#ffffff',
    fillOpacity: state?.selected ? 0.4 : state?.hovered ? 0.3 : 0.2,
  });

  // The Annotorious `OpenSeadragonViewer` renders a bare `<div>` with no
  // styling. OSD initialises off this element, so it must have a
  // measurable size *before* mount or the canvas paints into 0×0 and
  // nothing shows. We size the inner div via a descendant rule.
  return (
    <Box
      ref={hostRef}
      sx={{
        position: 'relative',
        width: '100%',
        height,
        bgcolor: 'grey.900',
        '&:fullscreen': { width: '100vw', height: '100vh' },
        '& .annotorious-osd-root': {
          width: '100%',
          height: '100%',
        },
      }}
    >
      <Annotorious>
        <OpenSeadragonAnnotator
          style={style}
          tool={tool === 'rectangle' || tool === 'polygon' ? tool : undefined}
          drawingEnabled={editable && (tool === 'rectangle' || tool === 'polygon')}
          userSelectAction={
            !editable
              ? UserSelectAction.NONE
              : tool === 'move'
                ? UserSelectAction.EDIT
                : UserSelectAction.SELECT
          }
          user={annotoriousUser}
        >
          <OpenSeadragonViewer
            className="annotorious-osd-root"
            options={options}
          />
          {showPopup && editable && (
            <OpenSeadragonAnnotationPopup
              popup={(props) => (
                <AnnotationPopup {...props} tagOptions={tagOptions} />
              )}
            />
          )}
          <OpenSeadragonHoverTooltip
            tooltip={(props) => <AnnotationTooltip {...props} />}
          />
          <AnnotationSync annotations={annotations} onChange={onChange} />
          {showToolbar && (
            <ViewerControls
              editable={editable}
              setEditable={setEditable}
              tool={tool}
              setTool={setTool}
              hostRef={hostRef}
            />
          )}
        </OpenSeadragonAnnotator>
      </Annotorious>
    </Box>
  );
}
