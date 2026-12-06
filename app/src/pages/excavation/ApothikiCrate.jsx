import React, { useEffect, useMemo, useState } from 'react';
import { isMobile } from 'react-device-detect';
import { useParams } from 'react-router-dom';
import { formatISO } from 'date-fns';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { makeRequest } from 'services/query';
import { defaultCrateProject } from 'helpers/apothiki';
import PageHeader from 'components/layout/PageHeader';
import TableDrawer from 'components/layout/TableDrawer';
import { ViewTable } from 'components/layout/Table';
import { HalfPage, DataEntry, ScrollSheet, LazySheet, LeftStack, RightStack, PageContent } from 'components/layout/Sheets';
import { CrateIcon } from 'components/LocalIcons';
import CrateFields from 'components/sheets/excavation/apothiki/CrateFields';
import CrateContents from 'components/sheets/excavation/apothiki/CrateContents';
import CrateLabel from 'components/sheets/excavation/apothiki/CrateLabel';
import CrateWhere from 'components/sheets/excavation/apothiki/CrateWhere';
import { checkinColumns, crateColumns, crateOverviewColumns } from 'components/sheets/excavation/apothiki/columns';

const listTable = 'list_crates';
const apiTable = 'edit_crate';

// The left side is one sheet, so on a desktop it needs no sheet menu. On a
// touch device the halves stack in portrait, and the side menus are how you
// move between them, so it keeps one there.
const leftMenuItems = isMobile ? [{ Icon: CrateIcon, scrollTarget: 'crateinfo', title: 'Crate' }] : undefined;

const rightMenuItems = [
  { iconClass: 'fa fa-tag fa-fw', scrollTarget: 'label', title: 'Label' },
  { iconClass: 'fa fa-th fa-fw', scrollTarget: 'where', title: 'Where' },
  { iconClass: 'fa fa-archive fa-fw', scrollTarget: 'contents', title: 'Contents' },
  { iconClass: 'fa fa-history fa-fw', scrollTarget: 'history', title: 'Check-in history' },
];

const Overview = () => <ViewTable columns={crateOverviewColumns} listTable={`${listTable}?order=identifier`} />;

/**
 * Apothiki crate record (#55): the crate's own fields on the left; what is
 * in it now, and every check-in into it, on the right.
 */
const ApothikiCrate = () => {
  const { id } = useParams();
  const { canEdit } = useMenuAccess('apothiki.crate');
  const [currData, setCurrData] = useState(null);
  const [locations, setLocations] = useState([]);
  const [historyKey, setHistoryKey] = useState(0);
  const projects = useStore((state) => state.projects) || [];
  const scopeProjects = useStore((state) => state.userSettings?.scopeProjects);
  const setCurrUuid = useStore((state) => state.setCurrUuid);

  // New crates start under the running project; the identifier and year come
  // from the database defaults (072).
  const initialData = useMemo(() => ({
    project: defaultCrateProject(projects, scopeProjects, formatISO(new Date(), { representation: 'date' })),
  }), [projects, scopeProjects]);

  const { loadCurrData } = useDataLoader();
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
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

  useEffect(() => {
    makeRequest('get', 'list_locations?order=path', {}, {})
      .then(setLocations)
      .catch((error) => console.error('Could not load locations:', error));
  }, []);

  return (
    <>
      <PageHeader IconComponent={CrateIcon} title="Crate" currData={currData} listTable={listTable} />
      <PageContent>
        <HalfPage>
          <LeftStack currData={currData} menuItems={leftMenuItems} OverviewComp={Overview} readOnly={!canEdit}>
            <DataEntry id="crateinfo">
              <CrateFields
                currData={currData}
                setCurrData={canEdit ? setCurrData : undefined}
                locations={locations}
              />
            </DataEntry>
          </LeftStack>
        </HalfPage>
        <HalfPage>
          <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit}>
            <CrateLabel crate={currData} />
            <LazySheet id="where">
              <CrateWhere crate={currData} />
            </LazySheet>
            <CrateContents
              crate={currData}
              onChanged={() => setHistoryKey((k) => k + 1)}
            />
            <LazySheet id="history">
              <ScrollSheet id="history" heading="Check-ins into this crate">
                <ViewTable
                  key={historyKey}
                  columns={checkinColumns}
                  listTable={currData ? `list_checkins?crate=eq.${currData.uuid}&order=checked_at.desc` : ''}
                />
              </ScrollSheet>
            </LazySheet>
          </RightStack>
        </HalfPage>
      </PageContent>
      <TableDrawer columns={crateColumns} listTable={`${listTable}?order=identifier`} />
    </>
  );
};

export default ApothikiCrate;
