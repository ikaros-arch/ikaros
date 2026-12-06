import React, { useEffect, useMemo, useState } from 'react';
import { isMobile } from 'react-device-detect';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { makeRequest } from 'services/query';
import { locationForSave, locationSheets } from 'helpers/apothiki';
import PageHeader from 'components/layout/PageHeader';
import TableDrawer from 'components/layout/TableDrawer';
import { ViewTable } from 'components/layout/Table';
import { HalfPage, DataEntry, LeftStack, RightStack, PageContent } from 'components/layout/Sheets';
import { StoreLocationIcon } from 'components/LocalIcons';
import LocationFields from 'components/sheets/excavation/apothiki/LocationFields';
import LocationContents from 'components/sheets/excavation/apothiki/LocationContents';
import { locationColumns, locationOverviewColumns } from 'components/sheets/excavation/apothiki/columns';

const listTable = 'list_locations';
const apiTable = 'edit_location';

// The left side is one sheet, so on a desktop it needs no sheet menu. On a
// touch device the halves stack in portrait, and the side menus are how you
// move between them, so it keeps one there.
const leftMenuItems = isMobile ? [{ Icon: StoreLocationIcon, scrollTarget: 'locationinfo', title: 'Location' }] : undefined;

/** Icons for the right-hand sheets; which sheets exist comes from locationSheets(). */
const SHEET_ICONS = {
  children: 'fa fa-sitemap fa-fw',
  walls: 'fa fa-th fa-fw',
  crates: 'fa fa-archive fa-fw',
};

const Overview = () => <ViewTable columns={locationOverviewColumns} listTable={`${listTable}?order=path`} />;

/**
 * Apothiki storage location (#55): a building, a room, or a stack of crates
 * in a room. Editing locations is superuser/admin only (072), so the menu
 * item resolves to read-only for other roles; crates can still be added
 * from here by anyone who may edit crates.
 */
const ApothikiLocation = () => {
  const { id } = useParams();
  const { canEdit } = useMenuAccess('apothiki.location');
  const { canEdit: canEditCrates } = useMenuAccess('apothiki.crate');
  const [currData, setCurrData] = useState(null);
  const [locations, setLocations] = useState([]);
  const setCurrUuid = useStore((state) => state.setCurrUuid);

  // Only the sheets this kind of location has: a stack has no sub-locations.
  const rightMenuItems = useMemo(
    () => locationSheets(currData?.kind).map(({ id, title }) => ({ iconClass: SHEET_ICONS[id], scrollTarget: id, title })),
    [currData?.kind],
  );

  // The time keeps a second blank location from colliding with the first
  // (names are unique within a parent); it is meant to be renamed at once.
  const initialData = useMemo(() => ({
    name: `New location ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    kind: 'building',
  }), [id]);

  // Memoised: useCrudActions re-runs its effect whenever this object changes.
  const dataForDb = useMemo(() => locationForSave(currData), [currData]);

  const { loadCurrData } = useDataLoader();
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    initialData,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined,
  });

  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
  }, [id]);

  useEffect(() => {
    if (currData?.uuid) setCurrUuid(currData.uuid);
  }, [currData?.uuid]);

  // Parent options. Reloaded per record, so a room added on the previous
  // page shows up as a parent here.
  useEffect(() => {
    makeRequest('get', 'list_locations?order=path', {}, {})
      .then(setLocations)
      .catch((error) => console.error('Could not load locations:', error));
  }, [id]);

  return (
    <>
      <PageHeader IconComponent={StoreLocationIcon} title="Location" currData={currData} listTable={listTable} />
      <PageContent>
        <HalfPage>
          <LeftStack currData={currData} menuItems={leftMenuItems} OverviewComp={Overview} readOnly={!canEdit}>
            <DataEntry id="locationinfo">
              <LocationFields
                currData={currData}
                setCurrData={canEdit ? setCurrData : undefined}
                locations={locations}
              />
            </DataEntry>
          </LeftStack>
        </HalfPage>
        <HalfPage>
          <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit}>
            <LocationContents
              key={currData?.uuid}
              location={currData}
              canEditLocations={canEdit}
              canEditCrates={canEditCrates}
            />
          </RightStack>
        </HalfPage>
      </PageContent>
      <TableDrawer columns={locationColumns} listTable={`${listTable}?order=path`} />
    </>
  );
};

export default ApothikiLocation;
