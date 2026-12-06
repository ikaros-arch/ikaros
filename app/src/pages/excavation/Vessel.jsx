import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { isMobile } from 'react-device-detect';

import { useStore } from '@/stores/store';
import { useLoadCurrData } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import TableDrawer from 'components/layout/TableDrawer';

import { standardColDef, dateColDef, linkColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { NavLeft, menuDefs } from 'components/layout/NavMenu';
import { PageContent, HalfPage, OverviewSheet } from 'components/layout/Sheets';
import SubClassPage from 'components/sheets/excavation/SubClassPage';

import LeftVessel from 'components/sheets/excavation/vessel/LeftVessel';
import LeftVesselPottery from 'components/sheets/excavation/vessel/LeftVesselPottery';
import RightVessel from 'components/sheets/excavation/vessel/RightVessel';
import { VesselList } from 'components/sheets/excavation/vessel/VesselList';

import {
  VesselIcon,
  PotteryIcon,
} from 'components/LocalIcons';

import { makeRequest } from 'services/query';
import { findConfig } from 'helpers/recordRoutes';
import { useTypeRedirect } from 'hooks/useTypeRedirect';

const typeCol = 'vessel_category';
const subCol = 'vessel_category_text';
const listTable = 'list_vessels';
const apiTable = 'edit_vessel';

const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Vessel ID'),
  standardColDef('vessel_category_text', 'Category', 2),
  standardColDef('trench_text', 'Trench', 2),
  standardColDef('phase_text', 'Phase', 2),
  standardColDef('member_count', 'Members'),
  standardColDef('certain_count', 'Certain'),
  standardColDef('possible_count', 'Possible'),
  dateColDef('updated_at', 'Updated', 'dateTime'),
  standardColDef('status_text', 'Status'),
];

// Per-category configuration mirroring `bagConfigs` in pages/excavation/Bag.jsx.
// Only Pottery has a specialised left panel for now; other categories fall
// back to the generic LeftVessel.
const vesselConfigs = [
  {
    type: 'Pottery',
    icon: PotteryIcon,
    apiTable: 'edit_vessel_pottery',
    leftComponent: LeftVesselPottery,
    rightComponent: RightVessel,
    listTable: `${listTable}?vessel_category_text=eq.Pottery`,
  },
];

/** The category label of a vessel, for the `/Vessel/<uuid>` redirect. */
const lookupVesselCategory = async (uuid) => {
  const rows = await makeRequest(
    'get', `${listTable}?uuid=eq.${uuid}&select=${subCol}`, {}, { 'X-Skip-Scope': '1' },
  );
  if (!rows?.length) return undefined;
  return { category: rows[0][subCol] };
};

const Vessel = () => {
  const { type, id } = useParams();
  const currData = useStore(state => state.currVessel);
  const setCurrData = useStore(state => state.setCurrVessel);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const navigate = useNavigate();

  // `/Vessel/<uuid>`: open the vessel under its category, or go to the
  // vessel overview when there is nowhere to open it.
  useTypeRedirect({
    type,
    page: 'Vessel',
    lookup: lookupVesselCategory,
    configs: vesselConfigs,
    onNotFound: () => navigate('/Vessel', { replace: true }),
  });

  const vesselConfig = findConfig(vesselConfigs, type);

  // Wire the global CRUD action bar (save / revert / delete) to the current
  // vessel record. When a Pottery vessel is loaded we PATCH/DELETE through
  // the pottery specialisation view so subclass-specific columns persist.
  const { canEdit } = useMenuAccess('vessel');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: vesselConfig ? vesselConfig.apiTable : apiTable,
    editTable: canEdit ? (vesselConfig ? vesselConfig.apiTable : apiTable) : undefined,
  });

  useEffect(() => {
    if (currData?.uuid) setCurrUuid(currData.uuid);
  }, [currData]);

  useLoadCurrData(
    type,
    id,
    vesselConfig ? vesselConfig.apiTable : apiTable,
    currData,
    setCurrData
  );

  if (vesselConfig) {
    return (
      <SubClassPage
        IconComponent={vesselConfig.icon}
        title={vesselConfig.type}
        LeftComponent={vesselConfig.leftComponent}
        RightComponent={vesselConfig.rightComponent}
        listTable={vesselConfig.listTable}
        listColumns={listColumns}
        subCol={subCol}
        currData={currData}
        setCurrData={setCurrData}
        ListComp={() => (
          <VesselList parent={vesselConfig.type} listTable={vesselConfig.listTable} />
        )}
      />
    );
  }

  // Overview page (no specific category in URL)
  return (
    <>
      <PageHeader IconComponent={VesselIcon} title="Vessel Data" />
      <PageContent>
        <HalfPage>
          <OverviewSheet>
            <VesselList parent={'vessel'} listTable={listTable} />
            {isMobile && <NavLeft menuItems={[menuDefs.table]} />}
          </OverviewSheet>
        </HalfPage>
        <HalfPage>
          {/* No vessel selected — placeholder. A future iteration could show
              category breakdown / recent vessels here. */}
        </HalfPage>
      </PageContent>
      <TableDrawer columns={listColumns} listTable={listTable} subCol={subCol} />
    </>
  );
};

export default Vessel;
