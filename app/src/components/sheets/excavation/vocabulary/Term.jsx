import React, { useEffect, useState } from 'react';

import { useStore } from '@/stores/store';
import useCrudActions from 'hooks/useCrudActions';
import { useDataLoader } from 'hooks/useDataLoader';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { LeftStack, RightStack, ScrollSheet } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import { SearchTable } from 'components/layout/Table';
import Audit from 'components/sheets/excavation/Audit';
import { TermFields } from 'components/input/excavation/VocabFields';
import { standardColDef, colDef } from '@/helpers/renderers';

const apiTable = 'edit_term';
const listTable = 'list_term_table';

const columns = [
  colDef.uuid,
  standardColDef('label', 'Name'),
  standardColDef('type', 'Type'),
  standardColDef('parent', 'Parent'),
  standardColDef('type_order', 'Sort order'),
];

const rightMenuItems = [
  { iconClass: 'fa fa-search fa-fw', scrollTarget: 'table', title: 'Search Terms' },
  menuDefs.audit,
];

export const LeftTerm = ({ NewComp }) => {
  console.log("Render LeftTerm");
  const currData = useStore(state => state.currTerm);
  const setCurrData = useStore(state => state.setCurrTerm);
  const [termList, setTermList] = useState([]);
  const { canEdit } = useMenuAccess('vocabulary');

  const { loadAllData } = useDataLoader();

  useEffect(() => {
    loadAllData(apiTable, setTermList);
  }, []);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined
  });

  return (
    <LeftStack currData={currData} NewComp={NewComp}>
      <TermFields
        currData={currData}
        setCurrData={canEdit ? setCurrData : undefined}
        termList={termList}
      />
    </LeftStack>
  );
};

export const RightTerm = () => {
  console.log("Render RightTerm");
  const currData = useStore(state => state.currTerm);
  const setCurrData = useStore(state => state.setCurrTerm);
  const termTypes = useStore(state => state.termTypes);

  return (
    <RightStack currData={true} menuItems={rightMenuItems}>
      <ScrollSheet id="table">
        <SearchTable
          listData={termTypes}
          searchCol={'label'}
          listCol={'type'}
          columns={columns}
          apiTable={listTable}
        />
      </ScrollSheet>
      <Audit
        currData={currData}
        setCurrData={setCurrData}
        parent={'vocabulary'}
      />
    </RightStack>
  );
};
