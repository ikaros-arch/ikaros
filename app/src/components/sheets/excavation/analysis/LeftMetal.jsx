import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  ObjectDetailFields,
} from 'components/input/excavation/MetalFields';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

const LeftMetal = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.metal');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_metal',
    editTable: canEdit ? 'edit_object_metal' : undefined
  });

  const leftMenuItems = [
    menuDefs.objectanalysis,
    menuDefs.spesdesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="objectanalysis" rolling >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="spesdesc" >
        <ObjectDetailFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftMetal;