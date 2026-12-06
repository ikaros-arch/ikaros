/**
 * useMeasureTool.js — the map measuring tool (#107) for any OpenLayers map.
 *
 *   const measure = useMeasureTool(olMapRef, { disabled: editMode });
 *   <MeasureButton measure={measure} />   in the map's top-right controls
 *   <MeasurePanel measure={measure} />    inside the map's positioned wrapper
 *
 * While active, a Draw interaction (a line, or a polygon in area mode) draws
 * on a layer of its own, with one Snap per visible vector layer, vertices and
 * edges both. Snapping follows the layers as they are switched on and off.
 * Draw's `stopClick` keeps a measuring click from also reaching the map's own
 * singleclick handler, so record popups do not open mid-measure.
 *
 * Heights: Draw makes 2D points. A point that lands on a vertex or edge with
 * a Z (as a snapped one does) takes that Z from the snap layers, so Δz and
 * slope distance appear where both ends of a segment have one.
 *
 * Measurements are not saved: one at a time, gone when the tool is turned
 * off or the next one starts.
 *
 * Keys while active: Esc cancels the line being drawn (or clears the last
 * one), Backspace removes its last point.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Draw from 'ol/interaction/Draw';
import Snap from 'ol/interaction/Snap';
import { unByKey } from 'ol/Observable';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import { Point } from 'ol/geom';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';

import {
  formatArea, formatLength, lineRows, measureLine, measurePolygon, polygonRows,
  segmentLabel, snapSources, withZAt,
} from 'helpers/measure';

const COLOUR = '#ff6d00';

const lineStroke = [
  new Style({ stroke: new Stroke({ color: 'rgba(255,255,255,0.9)', width: 5 }) }),
  new Style({
    stroke: new Stroke({ color: COLOUR, width: 2.5, lineDash: [8, 6] }),
    fill: new Fill({ color: 'rgba(255,109,0,0.12)' }),
  }),
];

const cursorStyle = new Style({
  image: new CircleStyle({
    radius: 5,
    fill: new Fill({ color: 'rgba(255,255,255,0.8)' }),
    stroke: new Stroke({ color: COLOUR, width: 2 }),
  }),
});

const label = (text, at, { bold = false, offsetY = 0 } = {}) => new Style({
  geometry: new Point(at),
  text: new Text({
    text,
    font: `${bold ? 'bold ' : ''}12px Arial, sans-serif`,
    fill: new Fill({ color: '#222' }),
    stroke: new Stroke({ color: '#fff', width: 3 }),
    offsetY,
    overflow: true,
  }),
});

/** Pixel distance within which a point snaps: wider for a finger. */
function snapTolerance() {
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  return coarse ? 20 : 10;
}

/** A measurement of a drawn geometry, heights taken from `sources`. */
function measureGeometry(geom, sources) {
  if (!geom) return null;
  const type = geom.getType();
  if (type === 'LineString') {
    const coords = geom.getCoordinates().map(c => withZAt(c, sources));
    return { mode: 'distance', coords, line: measureLine(coords) };
  }
  if (type === 'Polygon') {
    const ring = geom.getCoordinates()[0] || [];
    return { mode: 'area', ring, polygon: measurePolygon(ring) };
  }
  return null;
}

/** The readout rows for a measurement from `measureGeometry`. */
function measurementRows(m) {
  if (!m) return [];
  return m.mode === 'area' ? polygonRows(m.polygon) : lineRows(m.line);
}

/** Styles for a measured (or being-measured) geometry: the line, a label on
 *  each segment, and the total at the end — or the area inside a polygon. */
function measureStyles(feature, sources) {
  const geom = feature.getGeometry();
  if (!geom) return null;
  if (geom.getType() === 'Point') return cursorStyle;
  const m = measureGeometry(geom, sources);
  if (!m) return lineStroke;
  const styles = [...lineStroke];
  if (m.mode === 'distance') {
    const { coords, line } = m;
    line.segments.forEach((seg, i) => {
      if (seg.length === 0) return;
      const a = coords[i];
      const b = coords[i + 1];
      styles.push(label(segmentLabel(seg), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]));
    });
    if (line.segments.length > 1) {
      styles.push(label(formatLength(line.length), coords[coords.length - 1], { bold: true, offsetY: -16 }));
    }
  } else if (m.polygon.area > 0) {
    let at = null;
    try { at = geom.getInteriorPoint().getCoordinates().slice(0, 2); } catch { /* degenerate ring */ }
    if (at) styles.push(label(`${formatArea(m.polygon.area)}\n${formatLength(m.polygon.perimeter)}`, at, { bold: true }));
  }
  return styles;
}

export function useMeasureTool(olMapRef, { disabled = false } = {}) {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState('distance');
  const [drawing, setDrawing] = useState(false);
  const [measurement, setMeasurement] = useState(null);
  const drawRef = useRef(null);

  useEffect(() => { if (disabled) setActive(false); }, [disabled]);

  useEffect(() => {
    const map = olMapRef.current;
    if (!active || !map) return undefined;

    const source = new VectorSource();
    const layer = new VectorLayer({ source, zIndex: 1000, displayInLayerSwitcher: false });
    const sourcesNow = () => snapSources(map.getLayers().getArray(), [layer]);
    layer.setStyle(f => measureStyles(f, sourcesNow()));
    map.addLayer(layer);

    const draw = new Draw({
      source,
      type: mode === 'area' ? 'Polygon' : 'LineString',
      style: f => measureStyles(f, sourcesNow()),
      stopClick: true,
    });
    map.addInteraction(draw);
    drawRef.current = draw;

    // Snaps must come after Draw so they see the pointer first. Rebuilt
    // whenever a layer is shown or hidden, so only what is visible snaps.
    let snaps = [];
    const rebuildSnaps = () => {
      snaps.forEach(s => map.removeInteraction(s));
      const pixelTolerance = snapTolerance();
      snaps = sourcesNow().map(src => new Snap({ source: src, pixelTolerance }));
      snaps.forEach(s => map.addInteraction(s));
    };
    rebuildSnaps();
    const watched = [];
    const watch = (list) => {
      for (const l of list) {
        if (l === layer) continue;
        watched.push(l);
        l.on('change:visible', rebuildSnaps);
        if (typeof l.getLayers === 'function') watch(l.getLayers().getArray());
      }
    };
    watch(map.getLayers().getArray());

    let sketchKey = null;
    const update = (geom) => setMeasurement(measureGeometry(geom, sourcesNow()));
    draw.on('drawstart', (e) => {
      source.clear();
      setDrawing(true);
      const geom = e.feature.getGeometry();
      sketchKey = geom.on('change', () => update(geom));
      update(geom);
    });
    const stopSketch = () => {
      if (sketchKey) { unByKey(sketchKey); sketchKey = null; }
      setDrawing(false);
    };
    draw.on('drawend', (e) => {
      stopSketch();
      update(e.feature.getGeometry());
    });
    draw.on('drawabort', () => {
      stopSketch();
      setMeasurement(null);
    });

    const onKey = (e) => {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === 'Escape') {
        if (sketchKey) draw.abortDrawing();
        else { source.clear(); setMeasurement(null); }
      } else if (e.key === 'Backspace' && sketchKey) {
        e.preventDefault();
        draw.removeLastPoint();
      }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('keydown', onKey);
      watched.forEach(l => l.un('change:visible', rebuildSnaps));
      if (sketchKey) unByKey(sketchKey);
      snaps.forEach(s => map.removeInteraction(s));
      map.removeInteraction(draw);
      map.removeLayer(layer);
      drawRef.current = null;
      setDrawing(false);
      setMeasurement(null);
    };
  }, [active, mode, olMapRef]);

  const toggle = useCallback(() => setActive(a => !disabled && !a), [disabled]);
  const finish = useCallback(() => drawRef.current?.finishDrawing(), []);
  const undo = useCallback(() => drawRef.current?.removeLastPoint(), []);
  const cancel = useCallback(() => drawRef.current?.abortDrawing(), []);

  return {
    active, mode, drawing, measurement, disabled,
    rows: measurementRows(measurement),
    toggle, setActive, setMode, finish, undo, cancel,
  };
}
