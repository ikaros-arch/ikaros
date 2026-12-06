import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import {
  DescriptionFields
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  BagFields,
} from 'components/input/excavation/BagFields';
import {
  BagdetailFields,
} from 'components/input/excavation/PotteryFields';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

const LeftPottery = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('bag.pottery', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_bag_pottery',
    editTable: canEdit ? 'edit_bag_pottery' : undefined
  });

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.gendesc,
    menuDefs.bagdetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="baginfo" rolling >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <BagFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" rolling >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="bagdetails" >
        <BagdetailFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftPottery