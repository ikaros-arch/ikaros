import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { LeftStack, DataEntry } from 'components/layout/Sheets';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { DescriptionFields } from 'components/input/excavation/CommonFields';
import {
  VesselInventoryFields,
  VesselFields,
  VesselPotteryFields,
} from 'components/input/excavation/VesselFields';

/**
 * Left panel for a Pottery vessel: inventory, generic vessel info, pottery
 * analysis fields and a free-text description.
 */
const LeftVesselPottery = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('vessel.pottery');

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.bagdetails,
    menuDefs.gendesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit}>
      <DataEntry id="baginfo" rolling>
        <VesselInventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <VesselFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="bagdetails" rolling>
        <VesselPotteryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" rolling>
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftVesselPottery;
