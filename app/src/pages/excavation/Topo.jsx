import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { 
  TopoFields, 
  InventoryFields,
} from 'components/input/excavation/TopoFields';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, linkColDef, colDef } from '@/helpers/renderers';
import { SelectTable, ViewTable } from 'components/layout/Table';
import PageHeader from 'components/layout/PageHeader';
import { menuDefs } from 'components/layout/NavMenu';
import { EditMap, OverviewMap } from 'components/sheets/excavation/Map';
import { Images } from 'components/sheets/mima/MimaResources';
import { PageContent, HalfPage, LazySheet, LeftStack, DataEntry, RightStack, OverviewSheet, ScrollSheet } from "components/layout/Sheets";
import { TopoIcon } from 'components/LocalIcons';

const apiTable = 'edit_topo'
const listTable = 'list_topo'

const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('topo_point_type', 'Type', 2),
  standardColDef('status', 'Status'),
  standardColDef('area', 'Area', 2),
  standardColDef('trench', 'Trench', 2),
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid'),
  standardColDef('identifier', 'Id'),
  standardColDef('topo_point_type', 'Type', 2),
  standardColDef('status', 'Status'),
  standardColDef('area', 'Area', 2),
  standardColDef('trench', 'Trench', 2),
];

const LeftHalf = ({ currData, setCurrData, readOnly }) => {

  return (
    <LeftStack currData={currData} readOnly={readOnly} >
      <DataEntry id="contextinfo" >
        <InventoryFields currData={currData} setCurrData={setCurrData} />
        <TopoFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const RightHalf = ({ currData, setCurrData }) => {
  const [staticTable, setStaticTable] = useState(null);
  const [loading, setLoading] = useState(false);

  const rightMenuItems = [
    menuDefs.map,
    menuDefs.table,
    menuDefs.images,
  ];
  
  useEffect(() => {
    if (currData?.trench) {
      setStaticTable(`list_trenches?uuid=eq.${currData?.trench}`);
    }
  }, [currData]);

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} OverviewComp={OverviewMap}>
      <EditMap 
        currData={currData}
        setCurrData={setCurrData}
        staticTable={staticTable}
        parent={'topo'}
      />
      <LazySheet id="table">
        <ScrollSheet id="table">
          <ViewTable
          columns={overviewColumns}
          listTable={listTable}
          loading={loading}
          setLoading={setLoading}
          />
        </ScrollSheet>
      </LazySheet>
      <LazySheet id="images">
        <Images
          parent={'topo'}
        />
      </LazySheet>
    </RightStack>
  );
};

const Topo = () => {
  let { id } = useParams(); // Grabs the uuid from the URL
  console.log("Render Topo");
  const currData = useStore(state => state.currTopo);
  const setCurrData = useStore(state => state.setCurrTopo);
  const setCurrUuid = useStore(state => state.setCurrUuid);

  const { loadCurrData } = useDataLoader();
  const { canEdit } = useMenuAccess('topo');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_topo',  
    editTable: canEdit ? 'edit_topo' : undefined
  });

  //Preparing object for writing to database
  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData]); // This effect runs whenever `currData` changes

  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
  }, [id]);


  return (
    <>
      <PageHeader
        IconComponent={TopoIcon}
        title="Topo Data"
        currData={currData}
        listTable={listTable}
      />
      <PageContent>
        <HalfPage>
          { id ?
          <LeftHalf currData={currData} setCurrData={canEdit ? setCurrData : undefined} readOnly={!canEdit} />
            :
            <OverviewSheet>
              <ViewTable
                columns={overviewColumns}
                listTable={listTable}
              />
            </OverviewSheet>
          }
        </HalfPage>
        <HalfPage>
          <RightHalf currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        </HalfPage>
      </PageContent>
      <TableDrawer 
        columns={listColumns}
        listTable={listTable}
      />
    </>
  );
};

export default Topo;
