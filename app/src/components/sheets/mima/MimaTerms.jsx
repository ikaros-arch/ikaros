import React, { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import { TermFields } from '@/components/input/mima/VocabFields';
import RecordsTable from 'components/VocabRecords';
import Audit from 'components/sheets/mima/MimaAudit';
import { HalfPage, LeftStack, RightStack, ViewStack, ScrollSheet, DataEntry, DataView, } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import { SearchTable } from 'components/layout/Table';
import { colDef, standardColDef } from '@/helpers/renderers';


const LeftHalf = ({ currData, setCurrData }) => {
  return (
    <LeftStack currData={currData}>
      <DataEntry id="term" rolling>
        <TermFields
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
      <DataView id="term" rolling>
        <TermFields
          currData={currData}
        />
      </DataView>
    </ViewStack>
  );
};

const RightHalf = ({ currData, apiTable }) => {
  const userRole = useStore(state => state.userRole);
  const termTypes = useStore(state => state.termTypes);

  const listColumns = [
    standardColDef('term_name', 'Name'),
    standardColDef('term_type', 'Type'),
    colDef.authorities
  ];

  const rightMenuItems = [
    menuDefs.records,
    { iconClass: 'fa fa-search fa-fw', scrollTarget: 'table', title: 'Search Terms' },
  ];

  if (userRole === 'admin') {
    rightMenuItems.push(menuDefs.audit);
  }

  if (!currData) {
    return (
      <ViewStack currData={currData} menuItems={rightMenuItems} right>
        <ScrollSheet id="table" scrollable>
          <SearchTable 
            listData={termTypes}
            searchCol={'term_name'}
            listCol={'term_type'}
            columns={listColumns}
            apiTable={apiTable}
          />
        </ScrollSheet>
      </ViewStack>
    );
  }

  return (
    <RightStack currData={currData} menuItems={rightMenuItems}>
      <ScrollSheet id="records" scrollable>
        <RecordsTable 
          currData={currData} 
          parent={'term'}
        />
      </ScrollSheet>
      <ScrollSheet id="table" scrollable>
        <SearchTable 
          listData={termTypes}
          searchCol={'term_name'}
          listCol={'term_type'}
          columns={listColumns}
          apiTable={apiTable}
        />
      </ScrollSheet>
      { userRole === 'admin' && (
        <Audit 
          parent={'term'}
        />
      )}
    </RightStack>
  );
};

const Terms = () => {
  console.log("Render Terms")

  let { id } = useParams(); // Grabs the entryID from the URL 

  const currData = useStore(state => state.currTerm);
  const setCurrData = useStore(state => state.setCurrTerm);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
  const editMode = useStore(state => state.editMode);

  const apiTable = 'edit_terms'

  useEffect(() => {
    if (currData?.uuid && currData.uuid !== storedUuid) {
      setCurrUuid(currData.uuid);
    };
  }, [currData]);

  const { loadCurrData } = useDataLoader();
  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
  }, [id]);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: apiTable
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
          apiTable={apiTable}
        />
      </HalfPage>
    </>
  );
};

export default Terms;