import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import ProjectFields from 'components/input/excavation/ProjectFields';
import { ViewTable } from 'components/layout/Table';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, linkColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { menuDefs } from 'components/layout/NavMenu';
import ProjectAreaMap from 'components/sheets/excavation/map/ProjectAreaMap';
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
import { ProjectIcon } from 'components/LocalIcons';
import TrenchList from 'components/sheets/excavation/TrenchList';

const apiTable = 'edit_project';
const listTable = 'list_projects';

const listColumns = [
  colDef.uuid,
  standardColDef('title', 'Title', 3),
  standardColDef('project_type', 'Type'),
  standardColDef('fieldwork_period', 'Fieldwork'),
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid'),
  standardColDef('title', 'Title', 3),
  standardColDef('project_type', 'Type'),
  standardColDef('fieldwork_period', 'Fieldwork'),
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
        <ProjectFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const RightHalf = ({ currData, setCurrData, readOnly }) => {
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.trenches,
    menuDefs.biblio,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems}>
      <ProjectAreaMap
        currData={currData}
        setCurrData={readOnly ? undefined : setCurrData}
        editTable="edit_project"
        trenchFilter={currData?.uuid ? `project_uuid=eq.${currData.uuid}` : null}
      />
      <LazySheet id="trenchlist">
        <TrenchList currData={currData} parent={'project'} />
      </LazySheet>
      <LazySheet id="biblio">
        <BibliographyFields
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'project'}
          fieldName='literature'
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'project'} />
      </LazySheet>
    </RightStack>
  );
};

const Project = () => {
  const { id } = useParams();
  console.log('Render Project');
  const { canEdit } = useMenuAccess('project');
  const currData = useStore(state => state.currProject);
  const setCurrData = useStore(state => state.setCurrProject);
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
    console.log('Load Project Data for id:', id);
  }, [id]);

  return (
    <>
      <PageHeader
        IconComponent={ProjectIcon}
        title="Project"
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

export default Project;
