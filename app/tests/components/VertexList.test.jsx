/**
 * #111: the vertex list in GeoEditMode — committing typed values, giving
 * drawn vertices a height, and refusing text that isn't a number.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/stores/store', () => {
  const state = {
    terms: {
      geometry_source: [
        { label: 'GNSS capture', value: 'u1', text_value: 'gnss' },
        { label: 'Drawn on map', value: 'u2', text_value: 'drawn' },
      ],
    },
  };
  return { useStore: (sel) => sel(state) };
});

import VertexList from '../../src/components/sheets/excavation/map/VertexList';

const GNSS = { x: 375827.51, y: 4083259.141, z: 13.108, src: 'gnss' };
const DRAWN = { x: 375830, y: 4083262.5, z: null, src: 'drawn' };

const setup = (vertices = [GNSS, DRAWN]) => {
  const onChange = vi.fn();
  render(<VertexList vertices={vertices} onChange={onChange} />);
  return onChange;
};

const type = (label, text) => {
  const input = screen.getByLabelText(label);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
  return input;
};

describe('VertexList', () => {
  it('flags the vertices without an elevation', () => {
    setup();
    expect(screen.getByText('1 vertex has no elevation')).toBeTruthy();
    expect(screen.getByText('Drawn on map')).toBeTruthy();
  });

  it('gives a drawn vertex a height and keeps it drawn', () => {
    const onChange = setup();
    type('Vertex 2 elevation', '13,25 m');
    expect(onChange).toHaveBeenCalledWith([GNSS, { ...DRAWN, z: 13.25 }]);
  });

  it('marks a GNSS vertex typed when its easting is changed', () => {
    const onChange = setup();
    type('Vertex 1 easting', '375827.6');
    expect(onChange).toHaveBeenCalledWith([{ ...GNSS, x: 375827.6, src: 'typed' }, DRAWN]);
  });

  it('reverts text that is not a number, without calling onChange', () => {
    const onChange = setup();
    const input = type('Vertex 1 elevation', 'abc');
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe('13.108');
  });

  it('does nothing when a cell is left unchanged', () => {
    const onChange = setup();
    type('Vertex 1 northing', '4083259.141');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('sets one height for all vertices without one', () => {
    const onChange = setup([GNSS, DRAWN, { ...DRAWN, x: 375831 }]);
    fireEvent.change(screen.getByLabelText('Elevation for all of them (Z, m)'), { target: { value: '12.9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(onChange).toHaveBeenCalledWith([
      GNSS, { ...DRAWN, z: 12.9 }, { ...DRAWN, x: 375831, z: 12.9 },
    ]);
  });

  it('deletes and reorders vertices', () => {
    const onChange = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete vertex 1' }));
    expect(onChange).toHaveBeenLastCalledWith([DRAWN]);
    fireEvent.click(screen.getByRole('button', { name: 'Move vertex 1 down' }));
    expect(onChange).toHaveBeenLastCalledWith([DRAWN, GNSS]);
    fireEvent.click(screen.getByRole('button', { name: 'Move vertex 2 up' }));
    expect(onChange).toHaveBeenLastCalledWith([DRAWN, GNSS]);
  });

  it('offers to fill missing heights from the DEM when the editor can', () => {
    const onFillFromDem = vi.fn();
    render(<VertexList vertices={[GNSS, DRAWN]} onChange={() => {}} onFillFromDem={onFillFromDem} />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill from DEM' }));
    expect(onFillFromDem).toHaveBeenCalledTimes(1);
  });

  it('shows the DEM button busy while reading, and not at all without a handler or missing heights', () => {
    const { unmount } = render(
      <VertexList vertices={[GNSS, DRAWN]} onChange={() => {}} onFillFromDem={() => {}} fillingFromDem />);
    expect(screen.getByRole('button', { name: 'Reading DEM…' })).toBeDisabled();
    unmount();
    const { unmount: u2 } = render(<VertexList vertices={[GNSS, DRAWN]} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Fill from DEM' })).toBeNull();
    u2();
    render(<VertexList vertices={[GNSS]} onChange={() => {}} onFillFromDem={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Fill from DEM' })).toBeNull();
  });
});
