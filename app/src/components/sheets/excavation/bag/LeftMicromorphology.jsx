import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import {
  DescriptionFields
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  BagFields
} from 'components/input/excavation/BagFields';
import { BagDetailFields } from 'components/input/excavation/SpecialistFields';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

const LeftMicromorphology = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('bag.micromorphology', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_bag_micromorphology',
    editTable: canEdit ? 'edit_bag_micromorphology' : undefined
  });

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.gendesc,
    menuDefs.bagdetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="baginfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <BagFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="bagdetails" >
        <BagDetailFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftMicromorphology;