import React, { useEffect, useState } from 'react';

import { useStore } from '@/stores/store';
import useCrudActions from 'hooks/useCrudActions';
import { useDataLoader } from 'hooks/useDataLoader';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { LeftStack, RightStack, ScrollSheet } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import { SearchTable } from 'components/layout/Table';
import Audit from 'components/sheets/excavation/Audit';
import { EditMap } from 'components/sheets/excavation/Map';
import { ChronologyFields } from 'components/input/excavation/VocabFields';
import { standardColDef, colDef, boolColDef } from '@/helpers/renderers';

const apiTable = 'edit_chronology';

const columns = [
  colDef.uuid,
  standardColDef('period_name', 'Name'),
  standardColDef('period_abbrev', 'Abbreviation'),
  standardColDef('date_range', 'Date Range'),
  standardColDef('period_code', 'Period Code'),
  boolColDef('visible', 'Visible'),
];

const rightMenuItems = [
  { iconClass: 'fa fa-search fa-fw', scrollTarget: 'table', title: 'Search Chronology' },
  menuDefs.map,
  menuDefs.audit,
];

export const LeftChronology = ({ NewComp }) => {
  console.log("Render LeftChronology");
  const currData = useStore(state => state.currChronology);
  const setCurrData = useStore(state => state.setCurrChronology);
  const [chronoList, setChronoList] = useState(false);
  const [dataForDb, setDataForDb] = useState(null);
  const { canEdit } = useMenuAccess('vocabulary');

  // Strip geojson before sending to DB
  useEffect(() => {
    if (currData) {
      const { geojson, ...preppedData } = currData;
      setDataForDb(preppedData);
    }
  }, [currData]);

  const { loadAllData } = useDataLoader();

  useEffect(() => {
    loadAllData(apiTable, setChronoList);
  }, []);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined
  });

  return (
    <LeftStack currData={currData} NewComp={NewComp}>
      <ChronologyFields
        currData={currData}
        setCurrData={canEdit ? setCurrData : undefined}
        chronoList={chronoList}
      />
    </LeftStack>
  );
};

export const RightChronology = () => {
  console.log("Render RightChronology");
  const currData = useStore(state => state.currChronology);
  const setCurrData = useStore(state => state.setCurrChronology);

  return (
    <RightStack currData={true} menuItems={rightMenuItems}>
      <ScrollSheet id="table">
        <SearchTable
          searchCol={'period_name'}
          columns={columns}
          apiTable={apiTable}
        />
      </ScrollSheet>
      <EditMap
        currData={currData}
        setCurrData={setCurrData}
        parent={'chronology'}
      />
      <Audit
        currData={currData}
        setCurrData={setCurrData}
        parent={'chronology'}
      />
    </RightStack>
  );
};
