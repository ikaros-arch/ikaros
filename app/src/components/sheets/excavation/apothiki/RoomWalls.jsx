import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import { makeRequest } from 'services/query';
import { wallLayout, wallsToShow } from 'helpers/apothiki';

const BOX = 56;

/**
 * Schematic of a room's stacks, wall by wall: each stack a column of crates,
 * level 1 at the bottom, the way you'd see them standing in the room. The
 * stack or crate being looked at is highlighted, so "which crate is bag 245
 * in?" becomes "the third stack on the north wall, second from the top".
 *
 * Drawn from wall + order + level only (072); nothing is measured, so it is a
 * schematic, not a plan to scale.
 *
 * @param {object} props
 * @param {string} props.roomUuid
 * @param {string|null} [props.onlyWall] Show just this wall ('N'…), or
 *   `null` for the stacks not on a wall. Omit for every wall.
 * @param {string} [props.highlightStack]
 * @param {string} [props.highlightCrate]
 * @param {boolean} [props.onlyStackWall] Show only the wall `highlightStack`
 *   stands on: the compact view on a bag's or find's Apothiki sheet.
 */
const RoomWalls = ({ roomUuid, onlyWall, highlightStack, highlightCrate, onlyStackWall = false }) => {
  const navigate = useNavigate();
  const [stacks, setStacks] = useState([]);
  const [crates, setCrates] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!roomUuid) return;
    let live = true;
    Promise.all([
      makeRequest('get', `list_locations?parent=eq.${roomUuid}&kind=eq.stack`, {}, {}),
      makeRequest('get', `list_crates?room=eq.${roomUuid}&select=uuid,identifier,title,location,level`, {}, {}),
    ])
      .then(([s, c]) => { if (live) { setStacks(s); setCrates(c); setLoaded(true); } })
      .catch((error) => console.error('Could not load the room layout:', error));
    return () => { live = false; };
  }, [roomUuid]);

  const layout = useMemo(() => wallLayout(stacks, crates, roomUuid), [stacks, crates, roomUuid]);
  const walls = wallsToShow(layout.walls, { onlyWall, stackUuid: onlyStackWall ? highlightStack : undefined });

  if (loaded && walls.length === 0) {
    return <Typography variant="body2" color="text.secondary">No stacks here yet.</Typography>;
  }

  const crateChip = (c) => (
    <Chip
      key={c.uuid}
      size="small"
      label={c.identifier}
      color={c.uuid === highlightCrate ? 'primary' : 'default'}
      onClick={() => navigate(`/Apothiki/Crate/${c.uuid}`)}
      sx={{ m: 0.25 }}
    />
  );

  return (
    <Box>
      {walls.map((w) => (
        <Box key={w.wall ?? 'none'} sx={{ mb: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {w.wall ? `${w.label} wall` : w.label}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 1, alignItems: 'flex-end' }}>
            {w.stacks.map(({ stack, levels, unlevelled }) => {
              const current = stack.uuid === highlightStack;
              return (
                <Box
                  key={stack.uuid}
                  sx={{
                    flex: '0 0 auto',
                    p: 0.5,
                    borderRadius: 1,
                    border: 2,
                    borderColor: current ? 'primary.main' : 'transparent',
                  }}
                >
                  {/* Top level first, so level 1 sits at the bottom. */}
                  {[...levels].reverse().map((slot, i) => {
                    const lvl = levels.length - i;
                    const lit = slot.some((c) => c.uuid === highlightCrate);
                    return (
                      <Box
                        key={lvl}
                        title={slot.length ? slot.map((c) => `${c.identifier}${c.title ? ` · ${c.title}` : ''}`).join('\n') : `Level ${lvl}: empty`}
                        onClick={slot.length === 1 ? () => navigate(`/Apothiki/Crate/${slot[0].uuid}`) : undefined}
                        sx={{
                          width: BOX,
                          height: BOX * 0.6,
                          mb: 0.5,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: 0.5,
                          border: 1,
                          borderStyle: slot.length ? 'solid' : 'dashed',
                          borderColor: slot.length > 1 ? 'warning.main' : 'divider',
                          bgcolor: lit ? 'primary.main' : slot.length ? 'action.selected' : 'transparent',
                          color: lit ? 'primary.contrastText' : 'text.primary',
                          cursor: slot.length === 1 ? 'pointer' : 'default',
                          fontSize: 12,
                          fontWeight: 'bold',
                        }}
                      >
                        {slot.length > 1 ? `${slot.length}?` : slot[0]?.identifier ?? ''}
                      </Box>
                    );
                  })}
                  <Typography
                    variant="caption"
                    component="div"
                    onClick={() => navigate(`/Apothiki/Location/${stack.uuid}`)}
                    sx={{ textAlign: 'center', cursor: 'pointer', fontWeight: current ? 'bold' : 'normal', maxWidth: BOX }}
                    noWrap
                    title={stack.name}
                  >
                    {stack.name}
                  </Typography>
                  {unlevelled.length > 0 && (
                    <Box sx={{ maxWidth: BOX }} title="In this stack, but no level given">
                      {unlevelled.map(crateChip)}
                    </Box>
                  )}
                </Box>
              );
            })}
          </Box>
        </Box>
      ))}
      {onlyWall === undefined && !onlyStackWall && layout.loose.length > 0 && (
        <Box>
          <Typography variant="subtitle2">In the room, not in a stack</Typography>
          {layout.loose.map(crateChip)}
        </Box>
      )}
    </Box>
  );
};

export default RoomWalls;
