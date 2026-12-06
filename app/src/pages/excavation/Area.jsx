import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import AreaFields from 'components/input/excavation/AreaFields';
import { ViewTable } from 'components/layout/Table';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, linkColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { menuDefs } from 'components/layout/NavMenu';
import ProjectAreaMap from 'components/sheets/excavation/map/ProjectAreaMap';
import CesiumMap from 'components/sheets/excavation/map/CesiumMap';
import { BibliographyFields } from 'components/input/excavation/BibliographyFields';
import Audit from 'components/sheets/excavation/Audit';
import {
  HalfPage,
  DataEntry,
  LazySheet,
  LeftStack,
  RightStack,
  PageContent,
} from 'components/layout/Sheets';
import { AreaIcon } from 'components/LocalIcons';
import TrenchList from 'components/sheets/excavation/TrenchList';

const apiTable = 'edit_area';
const listTable = 'list_areas';

const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 3),
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 3),
];

const OverviewComp = () => (
  <ViewTable columns={overviewColumns} listTable={listTable} />
);

const LeftHalf = ({ currData, setCurrData, readOnly }) => {
  const leftMenuItems = [menuDefs.contextinfo];

  return (
    <LeftStack
      currData={currData}
      menuItems={leftMenuItems}
      OverviewComp={OverviewComp}
      readOnly={readOnly}
    >
      <DataEntry id="contextinfo">
        <AreaFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const RightHalf = ({ currData, setCurrData, readOnly }) => {
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.cesium3d,
    menuDefs.trenches,
    menuDefs.biblio,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems}>
      <ProjectAreaMap
        currData={currData}
        setCurrData={readOnly ? undefined : setCurrData}
        editTable="edit_area"
        trenchFilter={currData?.uuid ? `area=eq.${currData.uuid}` : null}
      />
      {/* The area's ground from its DEM, its rasters and its trenches in 3D (#83). */}
      <LazySheet id="cesium3d">
        <CesiumMap currData={currData} area />
      </LazySheet>
      <LazySheet id="trenchlist">
        <TrenchList currData={currData} parent={'area'} />
      </LazySheet>
      <LazySheet id="biblio">
        <BibliographyFields
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'area'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'area'} />
      </LazySheet>
    </RightStack>
  );
};

const Area = () => {
  const { id } = useParams();
  console.log('Render Area');
  const { canEdit } = useMenuAccess('area');
  const currData = useStore(state => state.currArea);
  const setCurrData = useStore(state => state.setCurrArea);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const [dataForDb, setDataForDb] = useState(null);

  const { loadCurrData } = useDataLoader();
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined,
  });

  // Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      setDataForDb(currData);
    }
    if (currData?.uuid) setCurrUuid(currData.uuid);
  }, [currData]);

  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
    console.log('Load Area Data for id:', id);
  }, [id]);

  return (
    <>
      <PageHeader
        IconComponent={AreaIcon}
        title="Area"
        currData={currData}
        listTable={listTable}
      />
      <PageContent>
        <HalfPage>
          <LeftHalf currData={currData} setCurrData={setCurrData} readOnly={!canEdit} />
        </HalfPage>
        <HalfPage>
          <RightHalf currData={currData} setCurrData={setCurrData} readOnly={!canEdit} />
        </HalfPage>
      </PageContent>
      <TableDrawer columns={listColumns} listTable={listTable} />
    </>
  );
};

export default Area;
