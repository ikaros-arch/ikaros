/**
 * #71: rasters as switchable layers on a map. A real ol.Map with a basemap
 * group and a data layer, as the trench/context/media maps have; the hook is
 * given its rasters through `deps`. Checked: what is on the map, and where.
 *
 * ORTHO and DEM are context rasters on a trench's map: listed, not on to
 * begin with. The rasters that ARE on to begin with, and the date slider,
 * have their own section at the end.
 */
import React, { useEffect, useRef } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import { Map, View } from 'ol';
import LayerGroup from 'ol/layer/Group';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';

vi.mock('services/rasterLayers', () => ({ fetchMapRasters: vi.fn(async () => []) }));
vi.mock('services/rasterUpload', () => ({ freshToken: vi.fn(async () => 'tok'), rasterBaseUrl: () => 'https://host/rasters' }));

import { useMapRasters, indexAboveBasemaps } from '../../src/hooks/useMapRasters';
import RasterLayersPanel from '../../src/components/sheets/excavation/map/RasterLayersPanel';
import { createBasemapLayers } from '../../src/components/sheets/excavation/map/olSetup';

const T = '0507fe8c-d528-4a06-a3d7-6fc101c7a3c8';
const S1 = '8c7be8f2-249b-485c-8ac0-9b90941f54fb';
const square = (x) => ({ type: 'Polygon', coordinates: [[[x, 4083000], [x + 40, 4083000], [x + 40, 4083030], [x, 4083030], [x, 4083000]]] });
const ORTHO = { uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Kav3 Orthophoto', raster_type_text: 'Orthophoto', parent_media: S1, parent_media_text: 'Kav3_EoS2026', level: 'context', at: null, geom: square(357000), file_metadata: { band_count: 4, max_zoom: 23 } };
const DEM = { uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Kav3 DEM', raster_type_text: 'DEM', parent_media: S1, parent_media_text: 'Kav3_EoS2026', level: 'context', at: null, geom: square(357100), file_metadata: { band_count: 1, value_min: 1, value_max: 9 } };

let map;
let dataLayer;
const makeDeps = (rows) => ({ fetchRasters: vi.fn(async () => rows), getToken: async () => 'tok', baseUrl: () => 'https://host/rasters' });

/** A map component in miniature: creates its map in an effect, then uses the hook, as the real ones do. */
const Harness = ({ scope, deps }) => {
  const olMapRef = useRef(null);
  useEffect(() => {
    dataLayer = new VectorLayer({ title: 'Trench outline', source: new VectorSource() });
    olMapRef.current = new Map({
      layers: [new LayerGroup({ title: 'Basemaps', layers: createBasemapLayers() }), new LayerGroup({ title: 'Reference', layers: [dataLayer] })],
      view: new View({ projection: 'EPSG:32635', center: [0, 0], zoom: 2 }),
    });
    map = olMapRef.current;
    return () => { olMapRef.current = null; };
  }, []);
  const rasters = useMapRasters(olMapRef, scope, deps);
  return <RasterLayersPanel rasters={rasters} />;
};

const topLevel = () => map.getLayers().getArray().map((l) => l.get('title'));
const rasterGroup = () => map.getLayers().getArray().find((l) => l.get('title') === 'Rasters');
const onMap = () => (rasterGroup() ? rasterGroup().getLayers().getArray() : []);
const urls = () => onMap().map((l) => l.getSource().getUrls()[0]);
const switchFor = (name) => screen.getByRole('switch', { name: new RegExp(name) });
const SCOPE = { trench: T };
// The switches appear before the effects that choose and draw have run; under
// a loaded full test run that gap is wide enough to fail a test now and then.
const found = async (...args) => {
  const element = await screen.findByRole(...args);
  await act(async () => {});
  return element;
};

beforeEach(() => { map = null; });

describe('indexAboveBasemaps', () => {
  const titled = (title, type) => ({ get: (key) => ({ title, type }[key]) });
  it('is the place straight after the basemaps, whether grouped or loose', () => {
    expect(indexAboveBasemaps([titled('Basemaps'), titled('Reference'), titled('Context')])).toBe(1);
    expect(indexAboveBasemaps([titled('OSM', 'base'), titled('Esri', 'base'), titled('Media')])).toBe(2);
    expect(indexAboveBasemaps([titled('Media')])).toBe(0);
    expect(indexAboveBasemaps([])).toBe(0);
  });
});

describe('useMapRasters', () => {
  it('lists the rasters of the map\'s scope without drawing any', async () => {
    const deps = makeDeps([ORTHO, DEM]);
    render(<Harness scope={SCOPE} deps={deps} />);
    expect(await screen.findByText('Contexts')).toBeInTheDocument();
    expect(deps.fetchRasters).toHaveBeenCalledWith(SCOPE);
    expect(switchFor('Kav3 Orthophoto')).not.toBeChecked();
    expect(switchFor('Kav3 DEM')).not.toBeChecked();
    expect(topLevel()).toEqual(['Basemaps', 'Reference']);
    expect(screen.queryByText('Raster opacity')).toBeNull();
  });

  it('shows nothing at all for a map with no rasters, and asks nothing for a map with no scope', async () => {
    const deps = makeDeps([]);
    const { container, rerender } = render(<Harness scope={SCOPE} deps={deps} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    const none = makeDeps([ORTHO]);
    rerender(<Harness scope={null} deps={none} />);
    await act(async () => {});
    expect(none.fetchRasters).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('draws a raster when it is switched on: above the basemaps, under the data layers, within its footprint', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    expect(topLevel()).toEqual(['Basemaps', 'Rasters', 'Reference']);
    expect(urls()).toEqual([`https://host/rasters/${ORTHO.uuid}/tiles/{z}/{x}/{y}?tilesize=512`]);
    expect(onMap()[0].getExtent()).toEqual([357000, 4083000, 357040, 4083030]);
    expect(screen.getByText('Raster opacity')).toBeInTheDocument();
  });

  it('takes it off again when switched off, leaving the others', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    fireEvent.click(switchFor('Kav3 DEM'));
    expect(onMap()).toHaveLength(2);
    const demLayer = onMap().find((l) => l.getSource().getUrls()[0].includes(DEM.uuid));
    fireEvent.click(switchFor('Kav3 Orthophoto'));
    expect(urls()).toEqual([expect.stringContaining(DEM.uuid)]);
    expect(onMap()[0]).toBe(demLayer);
  });

  it('keeps an elevation model under an image whichever was switched on first', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    fireEvent.click(switchFor('Kav3 DEM'));
    expect(urls().map((u) => u.split('/')[4])).toEqual([DEM.uuid, ORTHO.uuid]);
    // Never by zIndex: that counts across the whole map and would lift a raster over the data layers.
    expect(onMap().map((l) => l.getZIndex())).toEqual([undefined, undefined]);
    expect(urls().find((u) => u.includes(DEM.uuid))).toMatch(/rescale=1,9&colormap_name=terrain/);
  });

  it('one slider sets the opacity of all the rasters', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    fireEvent.change(screen.getByRole('slider', { name: 'Raster opacity' }), { target: { value: '0.4' } });
    expect(rasterGroup().getOpacity()).toBeCloseTo(0.4);
    fireEvent.click(switchFor('Kav3 DEM'));
    expect(rasterGroup().getOpacity()).toBeCloseTo(0.4);
    expect(dataLayer.getOpacity()).toBe(1);
  });

  it('zooms the map to a raster on request', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    const fit = vi.spyOn(map.getView(), 'fit');
    fireEvent.click(await found('button', { name: 'Zoom to Kav3 DEM' }));
    expect(fit).toHaveBeenCalledWith([357100, 4083000, 357140, 4083030], expect.objectContaining({ padding: [24, 24, 24, 24] }));
  });

  it('starts over with nothing shown when the map moves to another record', async () => {
    const first = makeDeps([ORTHO]);
    const { rerender } = render(<Harness scope={SCOPE} deps={first} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    expect(onMap()).toHaveLength(1);
    // The other record has the same raster too: it must not come over switched on.
    const second = makeDeps([ORTHO, DEM]);
    rerender(<Harness scope={{ parentMedia: S1 }} deps={second} />);
    await found('switch', { name: /Kav3 DEM/ });
    expect(onMap()).toHaveLength(0);
    expect(switchFor('Kav3 Orthophoto')).not.toBeChecked();
    expect(switchFor('Kav3 DEM')).not.toBeChecked();
  });

  it('builds the raster group again on a map that was torn down and recreated (#111)', async () => {
    // As GeoEditMode does: the same component builds a new map each time it is
    // opened, and has no scope while it has no map.
    const Reopening = ({ scope, version }) => {
      const olMapRef = useRef(null);
      useEffect(() => {
        olMapRef.current = new Map({
          layers: [new LayerGroup({ title: 'Basemaps', layers: createBasemapLayers() }),
            new LayerGroup({ title: 'Reference', layers: [new VectorLayer({ source: new VectorSource() })] })],
          view: new View({ projection: 'EPSG:32635', center: [0, 0], zoom: 2 }),
        });
        map = olMapRef.current;
        return () => { olMapRef.current = null; };
      }, [version]);
      return <RasterLayersPanel rasters={useMapRasters(olMapRef, scope, deps)} />;
    };
    const deps = makeDeps([ORTHO]);
    const { rerender } = render(<Reopening scope={SCOPE} version={1} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    const first = map;
    expect(onMap()).toHaveLength(1);

    rerender(<Reopening scope={null} version={2} />);
    await act(async () => {});
    expect(map).not.toBe(first);
    rerender(<Reopening scope={SCOPE} version={2} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    expect(topLevel()).toEqual(['Basemaps', 'Rasters', 'Reference']);
    expect(urls()).toEqual([expect.stringContaining(ORTHO.uuid)]);
  });

  it('does not go on listing the last record\'s rasters while the next record\'s are loading', async () => {
    const { rerender } = render(<Harness scope={SCOPE} deps={makeDeps([ORTHO])} />);
    await found('switch', { name: /Kav3 Orthophoto/ });
    const slow = { ...makeDeps([]), fetchRasters: vi.fn(() => new Promise(() => {})) };
    rerender(<Harness scope={{ parentMedia: S1 }} deps={slow} />);
    await act(async () => {});
    expect(screen.queryByRole('switch', { name: /Kav3 Orthophoto/ })).toBeNull();
  });

  it('draws a raster again when it is switched off and back on', async () => {
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO])} />);
    const toggle = await found('switch', { name: /Kav3 Orthophoto/ });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(onMap()).toHaveLength(0);
    fireEvent.click(toggle);
    expect(urls()).toEqual([expect.stringContaining(ORTHO.uuid)]);
  });

  it('does not ask again when the same record re-renders with a new scope object', async () => {
    const deps = makeDeps([ORTHO]);
    const { rerender } = render(<Harness scope={{ trench: T }} deps={deps} />);
    await screen.findByText('Contexts');
    rerender(<Harness scope={{ trench: T }} deps={deps} />);
    await act(async () => {});
    expect(deps.fetchRasters).toHaveBeenCalledTimes(1);
  });

  it('says so when the rasters cannot be loaded', async () => {
    const deps = { ...makeDeps([]), fetchRasters: vi.fn(async () => { throw new Error('offline'); }) };
    render(<Harness scope={SCOPE} deps={deps} />);
    expect(await screen.findByText('The rasters for this map could not be loaded.')).toBeInTheDocument();
  });

  it('says once why a raster\'s tiles are not arriving, and forgets it at the next switch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 503 });
    render(<Harness scope={SCOPE} deps={makeDeps([ORTHO, DEM])} />);
    fireEvent.click(await found('switch', { name: /Kav3 Orthophoto/ }));
    const tile = () => ({ setState: vi.fn(), getImage: () => ({ addEventListener() {}, removeEventListener() {} }) });
    const load = onMap()[0].getSource().getTileLoadFunction();
    await act(async () => { await load(tile(), 'u1'); await load(tile(), 'u2'); });
    // A later, different failure does not replace the first reason.
    fetchSpy.mockResolvedValue({ ok: false, status: 401 });
    await act(async () => { await load(tile(), 'u3'); });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/raster service is not running/);
    fireEvent.click(switchFor('Kav3 DEM'));
    expect(screen.queryByRole('alert')).toBeNull();
    fetchSpy.mockRestore();
  });
});

describe('useMapRasters: what is on to begin with, and the date slider', () => {
  const day = (month, dayOfMonth) => new Date(2026, month - 1, dayOfMonth, 12).getTime();
  const id = (n) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
  const photo = (n, title, level, at, extra = {}) => ({
    uuid: id(n), title, level, at, geom: square(357000 + n * 100), file_metadata: { band_count: 4 }, ...extra,
  });
  const AREA_APRIL = photo(1, 'Site April', 'area', day(4, 20));
  const AREA_JUNE = photo(2, 'Site June', 'area', day(6, 8));
  const CTX_MAY = photo(3, 'Context May', 'context', day(5, 7));
  const CTX_JUNE = photo(4, 'Context June', 'context', day(6, 1));
  const TRENCH_MAY = photo(5, 'Trench May', 'trench', day(5, 10));
  const ALL = [AREA_APRIL, AREA_JUNE, CTX_MAY, CTX_JUNE, TRENCH_MAY];
  const CONTEXT = 'becc8819-e992-498e-b588-f04af4d86cae';
  const shownTitles = () => screen.getAllByRole('switch').filter((el) => el.checked && el.closest('label')).map((el) => el.closest('label').textContent.replace(/ \(.*/, ''));
  // The switches are drawn before the effects that choose and draw have run: let those finish.
  const listed = async (heading) => { await screen.findByText(heading); await act(async () => {}); };
  const dateSlider = () => screen.getByRole('slider', { name: /^As of/ });

  it('a trench\'s map starts with the latest orthophoto of the trench and of the area, the area underneath', async () => {
    render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
    await listed('Trench');
    expect(shownTitles().sort()).toEqual(['Site June', 'Trench May']);
    expect(topLevel()).toEqual(['Basemaps', 'Rasters', 'Reference']);
    expect(urls().map((u) => u.split('/')[4])).toEqual([AREA_JUNE.uuid, TRENCH_MAY.uuid]);
    expect(dateSlider()).toHaveAttribute('aria-valuetext', '2026-06-08');
  });

  it('a context\'s map starts as of the day the context was closed', async () => {
    render(<Harness scope={{ context: CONTEXT, period: '[2026-05-05,2026-05-21)' }} deps={makeDeps(ALL)} />);
    await listed('This context');
    expect(shownTitles().sort()).toEqual(['Context May', 'Site April']);
    expect(urls()).toHaveLength(2);
    expect(dateSlider()).toHaveAttribute('aria-valuetext', '2026-05-10');
  });

  it('a context that is still open starts with the latest', async () => {
    render(<Harness scope={{ context: CONTEXT, period: '[2026-05-05,)' }} deps={makeDeps(ALL)} />);
    await listed('This context');
    expect(shownTitles().sort()).toEqual(['Context June', 'Site June']);
  });

  it('follows the closing date when it is filled in while the map is open, without asking again', async () => {
    const deps = makeDeps(ALL);
    const { rerender } = render(<Harness scope={{ context: CONTEXT, period: null }} deps={deps} />);
    await listed('This context');
    expect(shownTitles().sort()).toEqual(['Context June', 'Site June']);
    rerender(<Harness scope={{ context: CONTEXT, period: '[2026-05-05,2026-05-21)' }} deps={deps} />);
    expect(shownTitles().sort()).toEqual(['Context May', 'Site April']);
    expect(deps.fetchRasters).toHaveBeenCalledTimes(1);
  });

  it('moving the date slider chooses again for that date', async () => {
    render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
    await listed('Trench');
    // Stops: 04-20, 05-07, 05-10, 06-01, 06-08.
    expect(dateSlider()).toHaveAttribute('aria-valuemax', '4');
    fireEvent.change(dateSlider(), { target: { value: '2' } });
    expect(screen.getByText('As of 2026-05-10')).toBeInTheDocument();
    expect(shownTitles().sort()).toEqual(['Site April', 'Trench May']);
    fireEvent.change(dateSlider(), { target: { value: '0' } });
    expect(shownTitles()).toEqual(['Site April']);
    expect(urls()).toEqual([expect.stringContaining(AREA_APRIL.uuid)]);
  });

  it('a switch flipped by hand holds until the date is moved', async () => {
    render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
    await listed('Trench');
    fireEvent.click(switchFor('Context May'));
    fireEvent.click(switchFor('Site June'));
    expect(shownTitles().sort()).toEqual(['Context May', 'Trench May']);
    fireEvent.change(dateSlider(), { target: { value: '3' } });
    expect(shownTitles().sort()).toEqual(['Site April', 'Trench May']);
  });

  it('the next record starts from its own date, not from where the slider was left', async () => {
    const { rerender } = render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
    await listed('Trench');
    fireEvent.change(dateSlider(), { target: { value: '0' } });
    rerender(<Harness scope={{ context: CONTEXT, period: null }} deps={makeDeps(ALL)} />);
    await listed('This context');
    expect(dateSlider()).toHaveAttribute('aria-valuetext', '2026-06-08');
    expect(shownTitles().sort()).toEqual(['Context June', 'Site June']);
  });

  it('has no date slider when the rasters are all of one day, or of none', async () => {
    render(<Harness scope={{ trench: T }} deps={makeDeps([TRENCH_MAY, { ...AREA_JUNE, at: null }])} />);
    await listed('Trench');
    expect(screen.queryByRole('slider', { name: /^As of/ })).toBeNull();
    expect(shownTitles().sort()).toEqual(['Site June', 'Trench May']);
  });

  it('a photogrammetry record\'s map starts with nothing on', async () => {
    render(<Harness scope={{ parentMedia: S1 }} deps={makeDeps([photo(6, 'Session ortho', 'session', day(5, 7))])} />);
    await listed('From this record');
    expect(shownTitles()).toEqual([]);
    expect(onMap()).toHaveLength(0);
  });

  it('an area\'s map starts with the area\'s latest orthophoto', async () => {
    render(<Harness scope={{ area: 'faf8d164-f555-42b1-9093-63ddda21893b' }} deps={makeDeps([AREA_APRIL, AREA_JUNE])} />);
    await listed('Area');
    expect(shownTitles()).toEqual(['Site June']);
  });

  it('re-stacks when an older raster is switched on after a newer one', async () => {
    render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
    await listed('Trench');
    fireEvent.click(switchFor('Context June'));
    fireEvent.click(switchFor('Context May'));
    fireEvent.click(switchFor('Site April'));
    expect(urls().map((u) => u.split('/')[4])).toEqual([AREA_APRIL.uuid, AREA_JUNE.uuid, TRENCH_MAY.uuid, CTX_MAY.uuid, CTX_JUNE.uuid]);
  });

  describe('a group\'s own switch', () => {
    const group = (name) => screen.getByRole('switch', { name: `Group: ${name}` });

    it('is on for the groups a map starts with', async () => {
      render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
      await listed('Trench');
      expect(group('Trench')).toBeChecked();
      expect(group('Area')).toBeChecked();
      expect(group('Contexts')).not.toBeChecked();
    });

    it('on a trench\'s map, Contexts shows every context orthophoto up to the date, and follows the slider', async () => {
      render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
      await listed('Trench');
      fireEvent.click(group('Contexts'));
      expect(shownTitles().sort()).toEqual(['Context June', 'Context May', 'Site June', 'Trench May']);
      fireEvent.change(dateSlider(), { target: { value: '2' } });   // 05-10
      expect(shownTitles().sort()).toEqual(['Context May', 'Site April', 'Trench May']);
      fireEvent.change(dateSlider(), { target: { value: '0' } });   // 04-20
      expect(shownTitles()).toEqual(['Site April']);
      fireEvent.change(dateSlider(), { target: { value: '4' } });
      expect(shownTitles().sort()).toEqual(['Context June', 'Context May', 'Site June', 'Trench May']);
    });

    it('switched on part-way, it shows the group as of where the slider is', async () => {
      render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
      await listed('Trench');
      fireEvent.change(dateSlider(), { target: { value: '1' } });   // 05-07
      fireEvent.click(group('Contexts'));
      expect(shownTitles().sort()).toEqual(['Context May', 'Site April']);
    });

    it('switched off, it clears the group, leaves the others, and stays off when the date moves', async () => {
      render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
      await listed('Trench');
      fireEvent.click(switchFor('Context May'));
      fireEvent.click(group('Area'));
      expect(shownTitles().sort()).toEqual(['Context May', 'Trench May']);
      fireEvent.change(dateSlider(), { target: { value: '3' } });
      expect(shownTitles()).toEqual(['Trench May']);
      expect(group('Area')).not.toBeChecked();
    });

    it('the next record starts with its own groups on', async () => {
      const { rerender } = render(<Harness scope={{ trench: T }} deps={makeDeps(ALL)} />);
      await listed('Trench');
      fireEvent.click(group('Area'));
      rerender(<Harness scope={{ context: CONTEXT, period: null }} deps={makeDeps(ALL)} />);
      await listed('This context');
      expect(group('Area')).toBeChecked();
      expect(shownTitles().sort()).toEqual(['Context June', 'Site June']);
    });
  });
});
