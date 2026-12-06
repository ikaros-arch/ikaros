import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import {
  DescriptionFields
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  BagFields
} from 'components/input/excavation/BagFields';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

const LeftMicromorphology = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.micromorphology');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_micromorphology',
    editTable: canEdit ? 'edit_object_micromorphology' : undefined
  });

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.gendesc,
    menuDefs.bagdetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="baginfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <BagFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="bagdetails" >
      </DataEntry>
    </LeftStack>
  );
};

export default LeftMicromorphology;