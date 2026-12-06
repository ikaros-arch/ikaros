import React, { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocationFields from '../../../src/components/sheets/excavation/apothiki/LocationFields';

const ROOM = { uuid: 'r1', name: 'Room 1', kind: 'room', path: 'Store › Room 1' };
const STACK = { uuid: 's1', name: 'Stack 2', kind: 'stack', parent: 'r1', wall: null, wall_order: null, active: true };

/** Holds the record in state, like the page does; "Save" snapshots it as the page's save would. */
function Harness({ initial, onSave }) {
  const [rec, setRec] = useState(initial);
  return (
    <>
      <LocationFields currData={rec} setCurrData={setRec} locations={[ROOM]} />
      <button type="button" onClick={() => onSave(rec)}>Save</button>
    </>
  );
}

async function setup(initial = STACK) {
  const saved = [];
  const user = userEvent.setup();
  render(<Harness initial={initial} onSave={(r) => saved.push(r)} />);
  return { user, saved };
}

async function typeOrder(user, text) {
  const order = screen.getByLabelText('Order along wall');
  await user.click(order);
  await user.type(order, text);
}

async function pickWall(user, label) {
  await user.click(screen.getByLabelText('Wall'));
  await user.click(await screen.findByRole('option', { name: label }));
}

describe('LocationFields — a stack', () => {
  it('saves the order typed just before clicking Save', async () => {
    const { user, saved } = await setup();
    await typeOrder(user, '2');
    await user.click(screen.getByText('Save'));
    expect(saved.at(-1).wall_order).toBe(2);
  });

  it('has the order in the record before the field loses focus', async () => {
    // A Save that lands before the blur must still carry the value: the
    // field reports every keystroke, not only on blur (seen in testing:
    // a stack saved with its wall but no order).
    let latest;
    const user = userEvent.setup();
    function Spy() {
      const [rec, setRec] = useState(STACK);
      latest = rec;
      return <LocationFields currData={rec} setCurrData={setRec} locations={[ROOM]} />;
    }
    render(<Spy />);
    await typeOrder(user, '2');
    expect(latest.wall_order).toBe(2);
  });

  it('keeps the order when the wall is picked after it', async () => {
    const { user, saved } = await setup();
    await typeOrder(user, '2');
    await pickWall(user, 'North');
    await user.click(screen.getByText('Save'));
    expect(saved.at(-1)).toMatchObject({ wall: 'N', wall_order: 2 });
  });

  it('keeps the wall when the order is typed after it', async () => {
    const { user, saved } = await setup();
    await pickWall(user, 'North');
    await typeOrder(user, '2');
    await user.click(screen.getByText('Save'));
    expect(saved.at(-1)).toMatchObject({ wall: 'N', wall_order: 2 });
  });
});
