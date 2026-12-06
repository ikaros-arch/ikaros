import React, { useEffect, useState, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import { PlaceFields } from '@/components/input/mima/VocabFields';
import RecordsTable from 'components/VocabRecords';
import Audit from 'components/sheets/mima/MimaAudit';
import { HalfPage, ScrollSheet, LeftStack, RightStack, DataEntry, ViewStack, DataView } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import { SearchTable } from 'components/layout/Table';
import { colDef, standardColDef } from '@/helpers/renderers';
import { ReadMap, EditMap } from 'components/sheets/mima/MimaMap';

const LeftHalf = ({ currData, setCurrData }) => {
  console.log("Render LeftHalf for Places");
  console.log("Current Data:", currData);
  return (
    <LeftStack currData={currData}>
      <DataEntry id="place" rolling>
        <PlaceFields 
          currData={currData} 
          setCurrData={setCurrData} 
        />
      </DataEntry>
    </LeftStack>
  );
};

const ViewLeftHalf = ({ currData }) => {
  return (
    <ViewStack currData={currData}>
      <DataView id="place" rolling>
        <PlaceFields 
          currData={currData} 
        />
      </DataView>
    </ViewStack>
  );
};

const RightHalf = ({ currData, setCurrData, apiTable }) => {
  const userRole = useStore(state => state.userRole);
  const editMode = useStore(state => state.editMode);

  const listColumns = [
    colDef.uuid,
    colDef.name,
    standardColDef('place_type', 'Type'),
    colDef.authorities,
  ];

  const rightMenuItems = useMemo(() => {
    const items = [
      menuDefs.map,
      menuDefs.records,
      { iconClass: 'fa fa-search fa-fw', scrollTarget: 'table', title: 'Search Places' },
    ];
    if (userRole === 'admin') items.push(menuDefs.audit);
    return items;
  }, [userRole]);

  if (!currData) {
    return (
      <ScrollSheet id="table">
        <SearchTable 
          searchCol={'name'}
          columns={listColumns}
          apiTable={apiTable}
        />
      </ScrollSheet>
    )
  }

  if (!editMode) {
    return (
      <ViewStack currData={currData} menuItems={rightMenuItems} right>
        <ReadMap 
          allPlaces={[currData]}
          currPlace={currData?.uuid}
          parent={'place'}
        />
        <ScrollSheet id="records">
          <RecordsTable 
            currData={currData} 
            parent={'place'}
          />
        </ScrollSheet>
        <ScrollSheet id="table">
          <SearchTable 
            searchCol={'name'}
            columns={listColumns}
            apiTable={apiTable}
          />
        </ScrollSheet>
        { userRole === 'admin' && (
          <Audit 
            parent={'place'}
          />
        )}
      </ViewStack>
    );
  }

  return (
    <RightStack currData={currData} menuItems={rightMenuItems}>
      <EditMap 
        currData={currData}
        setCurrData={setCurrData}
        parent={'place'}
      />
      <ScrollSheet id="records">
        <RecordsTable 
          currData={currData} 
          parent={'place'}
        />
      </ScrollSheet>
      <ScrollSheet id="table">
        <SearchTable 
          searchCol={'name'}
          columns={listColumns}
          apiTable={apiTable}
        />
      </ScrollSheet>
      { userRole === 'admin' && (
        <Audit 
          parent={'place'}
        />
      )}
    </RightStack> 
  );
};

const Places = () => {
  console.log("Render Places");

  let { id } = useParams(); // Grabs the entryID from the URL

  const currData = useStore(state => state.currPlace);
  const setCurrData = useStore(state => state.setCurrPlace);
  const [dataForDb, setDataForDb] = useState(null);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
  const editMode = useStore(state => state.editMode);


  //Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      const { geojson, ...preppedData } = currData;
      setDataForDb(preppedData);
    };
    if (currData?.uuid && currData.uuid !== storedUuid) {
      setCurrUuid(currData.uuid);
    };
    // console.log("Data in currData updated:", currData);
  }, [currData]); // This effect runs whenever `currData` changes

  const apiTable = 'v_place';
  const editTable = 'edit_place';

  const { loadCurrData } = useDataLoader();
  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
  }, [id]);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    viewTable: apiTable,
    editTable: editTable
  });

  return (
    <>
      <HalfPage>
        { editMode ? (
          <LeftHalf currData={currData} setCurrData={setCurrData} />
        ) : (
          <ViewLeftHalf currData={currData} />
        )}
      </HalfPage>
      <HalfPage>
        <RightHalf 
          currData={currData}
          setCurrData={setCurrData}
          apiTable={apiTable}
        />
      </HalfPage>
    </>
  );
};

export default Places;