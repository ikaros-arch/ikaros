import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { DataGrid } from '@mui/x-data-grid';
import { makeRequest } from 'services/query';
import { storageStatus } from 'helpers/apothiki';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { menuDefs } from 'components/layout/NavMenu';
import { ScrollSheet } from 'components/layout/Sheets';
import { itemHistoryColumns } from './columns';
import ItemLabel from './ItemLabel';
import RoomWalls from './RoomWalls';

/** The label preview's width on this sheet: readable, without crowding out the history. */
const LABEL_MAX_WIDTH = 320;

const when = (iso) => (iso ? format(parseISO(iso), 'd MMM yyyy, HH:mm') : '');

/**
 * The Apothiki tab's menu entry, or nothing when the user has hidden the
 * Apothiki menu. Spread it into a record page's right-hand menu, and render
 * <ItemStorage> as the matching sheet under the same condition.
 */
export const useStorageMenu = () => {
  const { hidden } = useMenuAccess('apothiki');
  return hidden ? [] : [menuDefs.storage];
};

const RecordLink = ({ to, children }) => {
  const navigate = useNavigate();
  return (
    <Link component="button" variant="body1" onClick={() => navigate(to)} sx={{ verticalAlign: 'baseline' }}>
      {children}
    </Link>
  );
};

const crateText = (c) => `Crate ${c.identifier}${c.title ? ` — ${c.title}` : ''}`;

/**
 * The Apothiki sheet on a bag or find record (#55): the item's crate and
 * location now, its last check-in, and every check-in it has had. It can also reprint the item's
 * label. Check-ins are made on the Bag check and crate pages, not here. The
 * wording comes from storageStatus.
 *
 * @param {'bag'|'find'} kind Which record this is; it decides the label.
 */
const ItemStorage = ({ currData, kind }) => {
  const uuid = currData?.uuid;
  const [row, setRow] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!uuid) return undefined;
    let live = true;
    setLoading(true);
    Promise.all([
      makeRequest('get', `list_apothiki_items?uuid=eq.${uuid}`, {}, {}),
      makeRequest('get', `list_checkins?item=eq.${uuid}&order=checked_at.desc`, {}, {}),
    ])
      .then(([items, checkins]) => {
        if (!live) return;
        setRow(items?.[0] ?? null);
        setHistory(checkins ?? []);
      })
      .catch((error) => {
        console.error('Could not load storage:', error);
        if (live) { setRow(null); setHistory([]); }
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [uuid]);

  const s = storageStatus(row, history);
  const showWall = s.state === 'present' && Boolean(s.location?.room) && s.location.uuid !== s.location.room;

  return (
    <ScrollSheet id="storage" heading="Apothiki">
      {/* A column the height of the sheet: the summary and label take what
          they need, and the history table gets the rest. The table pages
          (autoPageSize) instead of running past the bottom of the sheet. */}
      <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ mb: 1, flexShrink: 0 }}>
        {loading ? (
          <Typography color="text.secondary">Loading…</Typography>
        ) : s.state === 'unchecked' ? (
          <Typography color="text.secondary">Not checked in yet.</Typography>
        ) : (
          <>
            {s.state === 'present' && (
              <Typography>
                In <RecordLink to={`/Apothiki/Crate/${s.crate.uuid}`}>{crateText(s.crate)}</RecordLink>
                {s.location ? (
                  <>, at <RecordLink to={`/Apothiki/Location/${s.location.uuid}`}>{s.location.path}</RecordLink></>
                ) : ', which is not placed in a location yet'}
              </Typography>
            )}
            {s.state === 'absent' && (
              <>
                <Typography>
                  Absent{s.reason ? `: ${s.reason}` : ''}
                </Typography>
                {s.lastSeenIn && (
                  <Typography variant="body2">
                    Last seen in <RecordLink to={`/Apothiki/Crate/${s.lastSeenIn.uuid}`}>{crateText(s.lastSeenIn)}</RecordLink>
                    {' '}on {when(s.lastSeenIn.checkedAt)}
                  </Typography>
                )}
              </>
            )}
            {s.comment && <Typography variant="body2">“{s.comment}”</Typography>}
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              Last checked {when(s.checkedAt)}{s.checkedBy ? ` by ${s.checkedBy}` : ''}
              {s.firstPresentAt ? `. First checked in ${when(s.firstPresentAt)}.` : '.'}
            </Typography>
          </>
        )}
      </Box>
      {/* The wall and the label side by side; they wrap onto two lines only
          when the sheet is too narrow. The label is kept small: it's a
          reprint of a known layout, and at full width it pushed the history
          off the screen on an iPad. */}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'flex-start', mb: 1, flexShrink: 0 }}>
        {/* The wall its stack stands on, with the stack outlined and the
            crate lit: "third stack on the north wall, second from the top".
            Only when the crate is in a stack; a crate placed loose in a room
            has no stack to show. */}
        {showWall && (
          <Box sx={{ flex: '0 1 auto', minWidth: 0 }}>
            <RoomWalls
              key={`${s.location.room}-${s.location.uuid}-${s.crate.uuid}`}
              roomUuid={s.location.room}
              highlightStack={s.location.uuid}
              highlightCrate={s.crate.uuid}
              onlyStackWall
            />
          </Box>
        )}
        <Box sx={{ flex: '1 1 240px', maxWidth: LABEL_MAX_WIDTH, ml: showWall ? 'auto' : 0 }}>
          <ItemLabel currData={currData} kind={kind} />
        </Box>
      </Box>
      {history.length > 0 && (
        <>
          <Typography variant="subtitle2" sx={{ mb: 1, flexShrink: 0 }}>Check-in history ({history.length})</Typography>
          <Box sx={{ flex: 1, minHeight: 220 }}>
            <DataGrid
              rows={history}
              columns={itemHistoryColumns}
              getRowId={(r) => r.uuid}
              initialState={{ columns: { columnVisibilityModel: { uuid: false } } }}
              density="compact"
              autoPageSize
              disableRowSelectionOnClick
            />
          </Box>
        </>
      )}
      </Box>
    </ScrollSheet>
  );
};

export default ItemStorage;
