import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import {
  DescriptionFields,
  InterpretationFields,
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  CommonContextFields,
  PotInterpretationFields,
} from 'components/input/excavation/ContextFields';
import { useMenuAccess } from 'hooks/useMenuAccess';
import useCrudActions from 'hooks/useCrudActions';

const apiTable = 'edit_context_section';

const LeftSection = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('context.section', currData);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined,
  });

  const leftMenuItems = [
    menuDefs.contextinfo,
    menuDefs.gendesc,
    menuDefs.spesdesc,
    menuDefs.interpretation,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate}>
      <DataEntry id="contextinfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <CommonContextFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="spesdesc" >
        <PotInterpretationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="interpretation" >
        <InterpretationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftSection;
