import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isMobile } from 'react-device-detect';

import { useStore } from '@/stores/store';
import { useLoadCurrData } from 'hooks/useDataLoader';
import PageHeader from 'components/layout/PageHeader';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, colDef, linkColDef } from '@/helpers/renderers';
import SubClassPage from 'components/sheets/excavation/SubClassPage';
import RightContext from 'components/sheets/excavation/context/RightContext';
import LeftFillDeposit from 'components/sheets/excavation/context/LeftFillDeposit';
import LeftCut from 'components/sheets/excavation/context/LeftCut';
import LeftSurface from 'components/sheets/excavation/context/LeftSurface';
import LeftStructure from 'components/sheets/excavation/context/LeftStructure';
import LeftSection from 'components/sheets/excavation/context/LeftSection';
import { PageContent, HalfPage, OverviewSheet, ScrollSheet, RightStack } from "components/layout/Sheets";
import { ContextIcon } from 'components/LocalIcons';
import { ViewTable } from 'components/layout/Table';
import { makeRequest } from 'services/query';
import { findConfig } from 'helpers/recordRoutes';
import { useTypeRedirect } from 'hooks/useTypeRedirect';
import MapComponent from 'components/sheets/excavation/MapTest';
import { NavLeft, menuDefs } from 'components/layout/NavMenu';
import NewMenu from 'components/buttons/NewMenu';
import { useMenuAccess } from 'hooks/useMenuAccess';

const typeCol = 'context_type';
const listTable = 'list_context_parent';
const apiTable = 'edit_context_filldeposit';

const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Context #'),
  standardColDef('trench', 'Trench', 2),
  standardColDef('title', 'Name', 2),
  standardColDef('context_type', 'Type', 2),
  standardColDef('context_shape', 'Shape'),
  standardColDef('status', 'Status')
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid', 'context_type'),
  standardColDef('identifier', 'Context #'),
  standardColDef('trench', 'Trench', 2),
  standardColDef('title', 'Name', 2),
  standardColDef('context_type', 'Type', 2),
  standardColDef('context_shape', 'Shape'),
  standardColDef('status', 'Status')
];

const contextConfigs = [
  {
    type: 'Fill',
    icon: ContextIcon,
    apiTable: 'edit_context_filldeposit',
    leftComponent: LeftFillDeposit,
    listTable: `${listTable}?context_type=ilike.Fill`
  },
  {
    type: 'Deposit',
    icon: ContextIcon,
    apiTable: 'edit_context_filldeposit',
    leftComponent: LeftFillDeposit,
    listTable: `${listTable}?context_type=ilike.Deposit`
  },
  {
    // Grave Fill is a context_type term but stores in prod.context_filldeposit;
    // route name `GraveFill` (no space) matches the menu link /Context/GraveFill.
    type: 'GraveFill',
    icon: ContextIcon,
    apiTable: 'edit_context_filldeposit',
    leftComponent: LeftFillDeposit,
    listTable: `${listTable}?context_type=ilike.Grave*Fill`
  },
  {
    type: 'Cut',
    icon: ContextIcon,
    apiTable: 'edit_context_cut',
    leftComponent: LeftCut,
    listTable: `${listTable}?context_type=ilike.Cut`
  },
  {
    type: 'Surface',
    icon: ContextIcon,
    apiTable: 'edit_context_surface',
    leftComponent: LeftSurface,
    listTable: `${listTable}?context_type=ilike.Surface`
  },
  {
    type: 'Structure',
    icon: ContextIcon,
    apiTable: 'edit_context_structure',
    leftComponent: LeftStructure,
    listTable: `${listTable}?context_type=ilike.Structure`
  },
  {
    type: 'Section',
    icon: ContextIcon,
    apiTable: 'edit_context_section',
    leftComponent: LeftSection,
    listTable: `${listTable}?context_type=ilike.Section`
  }
];


const RightOverview = () => {
  
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.threed,
  ];

  return (
    <RightStack
      menuItems={rightMenuItems}
      currData={true}
    >
      <MapComponent />
      <ScrollSheet id="threed">
      </ScrollSheet>
    </RightStack>
  );
};

/** The type label of a context, for the `/Context/<uuid>` redirect. */
const lookupContextType = async (uuid) => {
  const rows = await makeRequest(
    'get', `${listTable}?uuid=eq.${uuid}&select=${typeCol}`, {}, { 'X-Skip-Scope': '1' },
  );
  if (!rows?.length) return undefined;
  return { category: rows[0][typeCol] };
};

const Context = () => {
  let { type, id } = useParams();
  // canCreate: offline, new contexts can still be made (Phase I.2).
  const { canCreate } = useMenuAccess('context');
  const currData = useStore(state => state.currContext);
  const setCurrData = useStore(state => state.setCurrContext);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  // Narrow selector: subscribe only to the term list this page needs so
  // unrelated term updates don't re-render the entire Context tree.
  const typeTerms = useStore(state => state.terms?.[typeCol]);
  const [initialData, setInitialData] = useState({});

  // `/Context/<uuid>`: open the context under its type. Not found, or a
  // context with no type: show the list, as the record loader would have
  // (it skips this route, see useLoadCurrData), and clear the previous
  // context too, or its form shows under the list.
  useTypeRedirect({
    type,
    page: 'Context',
    lookup: lookupContextType,
    configs: contextConfigs,
    onNotFound: () => {
      setCurrData(null);
      useStore.getState().setTableOpen(true);
    },
  });

  const contextConfig = findConfig(contextConfigs, type);

  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData?.uuid]);

  useLoadCurrData(
    type,
    id,
    contextConfig ? contextConfig.apiTable : apiTable,
    currData,
    setCurrData
  );

  if (contextConfig) {
    return (
      <SubClassPage
        IconComponent={contextConfig.icon}
        title={contextConfig.type}
        LeftComponent={contextConfig.leftComponent}
        RightComponent={RightContext}
        listTable={contextConfig.listTable}
        listColumns={listColumns}
        subCol={typeCol}
        currData={currData}
        setCurrData={setCurrData}
        NewComp={() =>
          <NewMenu
            initialData={initialData}
            setInitialData={setInitialData}
            setCurrData={setCurrData}
            currData={currData}
            apiTable={contextConfig.apiTable}
            terms={typeTerms}
            typeCol={typeCol}
            parent="context"
          />
        }
      />
    );
  };

  return (
    <>
      <PageHeader
        IconComponent={ContextIcon}
        title="Context Data"
      />
      <PageContent>
        <HalfPage>
          <OverviewSheet
            NewComp={canCreate ? () =>
              <NewMenu
              initialData={initialData}
              setInitialData={setInitialData}
              setCurrData={setCurrData}
              currData={currData}
              apiTable={apiTable}
              terms={typeTerms}
              typeCol={typeCol}
              parent="context"
              />
            : undefined}
          >
            <ScrollSheet id="table">
              <ViewTable
                columns={overviewColumns}
                listTable={listTable}
              />
            </ScrollSheet>
            {isMobile &&
              <NavLeft menuItems={[menuDefs.table]} />
            }
          </OverviewSheet>
        </HalfPage>
        <HalfPage>
          <RightOverview />
        </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={listTable}
        subCol={typeCol}
      />
    </>
  );
};

export default Context;
