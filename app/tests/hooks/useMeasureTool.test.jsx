/**
 * #107: the measuring tool on a real ol.Map, built the way the map components
 * build theirs — in an effect, with a basemap group and grouped data layers.
 * A measurement is driven with Draw's own appendCoordinates/finishDrawing,
 * which fire the same drawstart/geometry change/drawend a pointer does.
 */
import React, { useEffect, useRef } from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { Map, Overlay, View } from 'ol';
import Feature from 'ol/Feature';
import { LineString, Point } from 'ol/geom';
import Draw from 'ol/interaction/Draw';
import Snap from 'ol/interaction/Snap';
import LayerGroup from 'ol/layer/Group';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';

import { useMeasureTool } from '../../src/hooks/useMeasureTool';
import { MeasureButton, MeasurePanel } from '../../src/components/sheets/excavation/map/MeasureTool';
import { createBasemapLayers } from '../../src/components/sheets/excavation/map/olSetup';

const E = 380000;
const N = 4083000;

let map;
let levels;   // visible: a context outline with heights
let finds;    // hidden to begin with
let dataGroup;

const Harness = ({ disabled = false }) => {
  const olMapRef = useRef(null);
  useEffect(() => {
    levels = new VectorLayer({
      source: new VectorSource({
        features: [new Feature(new LineString([[E, N, 10], [E + 10, N, 10.5]]))],
      }),
    });
    finds = new VectorLayer({
      source: new VectorSource({ features: [new Feature(new Point([E + 3, N + 4, 9.2]))] }),
      visible: false,
    });
    dataGroup = new LayerGroup({ layers: [levels, finds] });
    olMapRef.current = new Map({
      layers: [new LayerGroup({ layers: createBasemapLayers() }), dataGroup],
      view: new View({ projection: 'EPSG:32635', center: [E, N], zoom: 18 }),
    });
    map = olMapRef.current;
    // Draw asks the map for pixels (to tell when a click closes a polygon),
    // which needs a rendered frame; happy-dom has no canvas to render one.
    // 10 px to the metre stands in.
    map.getPixelFromCoordinate = ([x, y]) => [(x - E) * 10, (N - y) * 10];
  }, []);
  const measure = useMeasureTool(olMapRef, { disabled });
  return (
    <>
      <MeasureButton measure={measure} />
      <MeasurePanel measure={measure} />
    </>
  );
};

const interactionsOf = (Type) => map.getInteractions().getArray().filter(i => i instanceof Type);
const snappedSources = () => interactionsOf(Snap).map(s => s.source_ ?? null);
const draw = () => interactionsOf(Draw)[0];
const button = () => screen.getByTitle(/Measure distance or area|Stop measuring/);
const turnOn = () => fireEvent.click(button());

beforeEach(() => { map = null; });

describe('turning the tool on and off', () => {
  it('adds a Draw and a Snap per visible vector layer, and takes them away again', () => {
    render(<Harness />);
    const before = map.getLayers().getLength();
    expect(interactionsOf(Draw)).toHaveLength(0);

    turnOn();
    expect(interactionsOf(Draw)).toHaveLength(1);
    expect(interactionsOf(Snap)).toHaveLength(1);
    expect(map.getLayers().getLength()).toBe(before + 1);
    expect(screen.getByTestId('measure-panel')).toBeTruthy();
    expect(button().getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTitle('Stop measuring'));
    expect(interactionsOf(Draw)).toHaveLength(0);
    expect(interactionsOf(Snap)).toHaveLength(0);
    expect(map.getLayers().getLength()).toBe(before);
    expect(screen.queryByTestId('measure-panel')).toBeNull();
  });

  it('puts the Snaps after the Draw, so they see the pointer first', () => {
    render(<Harness />);
    turnOn();
    const all = map.getInteractions().getArray();
    const iDraw = all.findIndex(i => i instanceof Draw);
    const iSnap = all.findIndex(i => i instanceof Snap);
    expect(iSnap).toBeGreaterThan(iDraw);
  });

  it('stops measuring clicks from reaching the map, so record popups stay shut', () => {
    // A click needs a rendered map to simulate, and happy-dom cannot render
    // one; Draw keeps this option in a private field, checked directly.
    render(<Harness />);
    turnOn();
    expect(draw().stopClick_).toBe(true);
  });

  it('follows layers being shown and hidden, groups included', () => {
    render(<Harness />);
    turnOn();
    expect(interactionsOf(Snap)).toHaveLength(1);
    act(() => finds.setVisible(true));
    expect(interactionsOf(Snap)).toHaveLength(2);
    act(() => dataGroup.setVisible(false));
    expect(interactionsOf(Snap)).toHaveLength(0);
  });

  it('stops listening to layers once turned off', () => {
    render(<Harness />);
    turnOn();
    fireEvent.click(screen.getByTitle('Stop measuring'));
    act(() => finds.setVisible(true));
    expect(interactionsOf(Snap)).toHaveLength(0);
  });

  it('cannot be used while disabled, and turns off when it becomes so', () => {
    const { rerender } = render(<Harness />);
    turnOn();
    expect(interactionsOf(Draw)).toHaveLength(1);
    rerender(<Harness disabled />);
    expect(interactionsOf(Draw)).toHaveLength(0);
    expect(button().disabled).toBe(true);
  });
});

describe('measuring', () => {
  it('shows the distance as it is drawn, and Δz where both ends snapped onto heights', () => {
    render(<Harness />);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E + 10, N]]));
    expect(screen.getByText('10.00 m', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('+50 cm')).toBeTruthy();
    expect(screen.getByText('Done')).toBeTruthy();

    act(() => draw().finishDrawing());
    expect(screen.queryByText('Done')).toBeNull();
    expect(screen.getByText('10.00 m', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('Copy')).toBeTruthy();
  });

  it('gives no Δz for a point that lands on nothing', () => {
    render(<Harness />);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E, N + 5]]));
    expect(screen.getByText('5.00 m', { selector: 'dd' })).toBeTruthy();
    expect(screen.queryByText(/Δz/)).toBeNull();
  });

  it('takes heights only from layers that are on', () => {
    render(<Harness />);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E + 3, N + 4]]));
    expect(screen.queryByText(/Δz/)).toBeNull();
    act(() => draw().abortDrawing());
    act(() => finds.setVisible(true));
    act(() => draw().appendCoordinates([[E, N], [E + 3, N + 4]]));
    expect(screen.getByText('−80 cm')).toBeTruthy();
  });

  it('measures an area in area mode', () => {
    render(<Harness />);
    turnOn();
    fireEvent.click(screen.getByText('Area'));
    expect(interactionsOf(Draw)).toHaveLength(1);
    act(() => draw().appendCoordinates([[E, N], [E + 10, N], [E + 10, N + 5], [E, N + 5]]));
    act(() => draw().finishDrawing());
    expect(screen.getByText('50.00 m²')).toBeTruthy();
    expect(screen.getByText('30.00 m')).toBeTruthy();
  });

  it('removes the last point with Backspace and cancels with Esc', () => {
    render(<Harness />);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E, N + 5], [E, N + 7]]));
    expect(screen.getByText('7.00 m', { selector: 'dd' })).toBeTruthy();
    act(() => { fireEvent.keyDown(document, { key: 'Backspace' }); });
    expect(screen.getByText('5.00 m', { selector: 'dd' })).toBeTruthy();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByText('Distance', { selector: 'dt' })).toBeNull();
    expect(screen.queryByText('Done')).toBeNull();
  });

  it('leaves keys typed into a field alone', () => {
    render(<><Harness /><input data-testid="field" /></>);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E, N + 5], [E, N + 7]]));
    act(() => { fireEvent.keyDown(screen.getByTestId('field'), { key: 'Backspace' }); });
    expect(screen.getByText('7.00 m', { selector: 'dd' })).toBeTruthy();
  });

  it('starts each measurement afresh and forgets it when turned off', () => {
    render(<Harness />);
    turnOn();
    act(() => draw().appendCoordinates([[E, N], [E, N + 5]]));
    act(() => draw().finishDrawing());
    act(() => draw().appendCoordinates([[E, N], [E + 2, N]]));
    const own = map.getLayers().getArray().at(-1).getSource();
    expect(own.getFeatures()).toHaveLength(0); // the finished one is cleared; the sketch is Draw's own
    fireEvent.click(screen.getByTitle('Stop measuring'));
    turnOn();
    expect(screen.queryByText('Distance', { selector: 'dt' })).toBeNull();
  });
});

describe('in a map with a popup overlay', () => {
  // The map components put the panel next to their popup's element, which
  // OpenLayers moves out into its own overlay container when the Overlay is
  // made. React must not need that element to place the panel: inserting
  // the panel "before" it crashed the page as soon as the tool was turned on.
  const PopupHarness = () => {
    const olMapRef = useRef(null);
    const mapDiv = useRef(null);
    const popupRef = useRef(null);
    useEffect(() => {
      olMapRef.current = new Map({
        target: mapDiv.current,
        layers: [],
        overlays: [new Overlay({ element: popupRef.current })],
        view: new View({ projection: 'EPSG:32635', center: [E, N], zoom: 18 }),
      });
      map = olMapRef.current;
    }, []);
    const measure = useMeasureTool(olMapRef);
    return (
      <div>
        <MeasureButton measure={measure} />
        <div>
          <div ref={mapDiv} />
          <MeasurePanel measure={measure} />
          <div ref={popupRef}><span>popup</span></div>
        </div>
      </div>
    );
  };

  it('opens the panel even though OpenLayers has moved the popup element', () => {
    render(<PopupHarness />);
    turnOn();
    expect(screen.getByTestId('measure-panel')).toBeTruthy();
  });
});
