import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import TrenchFields from 'components/input/excavation/TrenchFields';
import {
  InventoryFields,
  DescriptionFields,
  InterpretationFields
} from 'components/input/excavation/CommonFields';
import { ViewTable } from 'components/layout/Table';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, linkColDef, dateColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { NavRight, menuDefs } from 'components/layout/NavMenu';
import { OverviewMap } from 'components/sheets/excavation/Map';
import TrenchMap from 'components/sheets/excavation/map/TrenchMap';
import CesiumMap from 'components/sheets/excavation/map/CesiumMap';
import { BibliographyFields } from 'components/input/excavation/BibliographyFields';
import { Threed } from 'components/sheets/mima/Mima3d';
import { FieldPhotos } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';
import { HalfPage, DataEntry, ScrollSheet, LazySheet, LeftStack, RightStack, PageContent } from "components/layout/Sheets";
import { EditRelationships } from "components/sheets/excavation/Relationships";
import { TrenchIcon } from 'components/LocalIcons';

import { BagList } from 'components/sheets/excavation/bag/BagList';
import FindList from 'components/sheets/excavation/find/FindList';
import SherdList from 'components/sheets/excavation/bag/SherdList';
import Charts from 'components/sheets/excavation/Charts';

const listTable = 'list_trenches';
const linkColumns = [
  colDef.uuid,
  linkColDef('uuid', 'context_type', '/Context/'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 2),
  standardColDef('context_type', 'Type', 2),
  dateColDef('opened', 'Opened'),
  dateColDef('closed', 'Closed'),
  standardColDef('status', 'Status')
];

const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 2),
  standardColDef('area_text', 'Area', 2),
  standardColDef('project', 'Project', 2),
  dateColDef('opened', 'Opened'),
  dateColDef('closed', 'Closed'),
  standardColDef('status', 'Status')
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid'),
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Name', 2),
  standardColDef('area_text', 'Area', 2),
  standardColDef('project', 'Project', 2),
  dateColDef('opened', 'Opened'),
  dateColDef('closed', 'Closed'),
  standardColDef('status', 'Status')
];

const OverviewComp = () => {
  return (
    <ViewTable columns={overviewColumns} listTable={listTable} />
  );
};

const LeftHalf = ({ currData, setCurrData, readOnly }) => {

  const leftMenuItems = [
    menuDefs.contextinfo,
    menuDefs.gendesc,
    menuDefs.interpretation,
  ];

  return (
    <LeftStack
      currData={currData}
      menuItems={leftMenuItems}
      OverviewComp={OverviewComp}
      readOnly={readOnly}
    >
      <DataEntry id="contextinfo" >
        <InventoryFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} idAsText />
        <TrenchFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
      <DataEntry id="interpretation" >
        <InterpretationFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};


const RightHalf = ({ currData, setCurrData, readOnly }) => {

  const rightMenuOverviewItems = [
    menuDefs.map,
    menuDefs.threed,
  ];

  const rightMenuItems = [
    menuDefs.map,
    menuDefs.cesium3d,
    menuDefs.rel,
    menuDefs.contexts,
    menuDefs.bags,
    menuDefs.finds,
    menuDefs.sherds,
    menuDefs.images,
    menuDefs.charts,
    menuDefs.biblio,
    menuDefs.audit,
    menuDefs.threed,
  ];

  const OverviewComp = () => {
    return (
      <>
        <OverviewMap
          parent={'trench'}
        />
        <ScrollSheet id="threed" >
        </ScrollSheet>
        <NavRight menuItems={rightMenuOverviewItems} />
      </>
    );
  };

  return (
    <RightStack
      currData={currData}
      menuItems={rightMenuItems}
      OverviewComp={OverviewComp}
      readOnly={readOnly}
    >
      <TrenchMap currData={currData} />
      {/* The trench's ground from the DEM, its rasters, contexts and ASUs in 3D (#83). */}
      <LazySheet id="cesium3d">
        <CesiumMap currData={currData} trench />
      </LazySheet>
      <LazySheet id="rel">
        <EditRelationships
          currData={currData}
          parent={'trench'}
        />
      </LazySheet>
      <LazySheet id="contextlist">
        <ScrollSheet id="contextlist" heading="Contexts" >
          <ViewTable
            columns={linkColumns}
            listTable={currData ? `list_context_parent?trench=eq.${currData.identifier}` : ''}
          />
        </ScrollSheet>
      </LazySheet>
      <LazySheet id="baglist">
        <BagList currData={currData} parent={'trench'} />
      </LazySheet>
      <LazySheet id="findlist">
        <FindList currData={currData} parent={'trench'} />
      </LazySheet>
      <LazySheet id="sherdlist">
        <SherdList currData={currData} parent={'trench'} />
      </LazySheet>
      <LazySheet id="images">
        <FieldPhotos
          parent={'trench'}
        />
      </LazySheet>
      <LazySheet id="charts">
        <Charts currData={currData} />
      </LazySheet>
      <LazySheet id="biblio">
        <BibliographyFields
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'trench'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'trench'}
        />
      </LazySheet>
      <LazySheet id="threed">
        <Threed
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'trench'}
        />
      </LazySheet>
    </RightStack>
  );
};


const Trench = () => {
  let { id } = useParams(); // Grabs the uuid from the URL  
  console.log("Render Trench")
  const { canEdit } = useMenuAccess('trench');
  const currData = useStore(state => state.currTrench);
  const setCurrData = useStore(state => state.setCurrTrench);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const [dataForDb, setDataForDb] = useState(null);

  const { loadCurrData } = useDataLoader();
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    viewTable: 'edit_trench',
    editTable: canEdit ? 'edit_trench' : undefined
  });

  //Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      const { index_topic_names, keyword_names, tag_names, links, geom, placename, place_authority, ...preppedData } = currData;
      setDataForDb(preppedData);
    }
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    };
  }, [currData]); // This effect runs whenever `currData` changes

  const apiTable = 'edit_trench';

  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
    console.log("Load Trench Data for id: ", id);
  }, [id]);

  useEffect(() => {
    console.log("Trench Data: ", currData);
  }, [currData]);

  return (
    <>
      <PageHeader
        IconComponent={TrenchIcon}
        title="Trench Data"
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
      <TableDrawer 
        columns={listColumns}
        listTable={listTable}
      />
    </>
  );
};

export default Trench;
