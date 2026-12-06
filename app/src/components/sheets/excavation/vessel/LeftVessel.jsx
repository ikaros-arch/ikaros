import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { LeftStack, DataEntry } from 'components/layout/Sheets';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { DescriptionFields } from 'components/input/excavation/CommonFields';
import {
  VesselInventoryFields,
  VesselFields,
} from 'components/input/excavation/VesselFields';

/**
 * Generic left panel for vessels of any (or unknown) category. Pottery uses
 * `LeftVesselPottery` instead.
 */
const LeftVessel = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('vessel');

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.gendesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit}>
      <DataEntry id="baginfo" rolling>
        <VesselInventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <VesselFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" rolling>
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftVessel;
