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

const LeftShell = ({ currData, setCurrData, NewComp }) => {

  const leftMenuItems = [
    menuDefs.baginfo,
    menuDefs.gendesc,
    menuDefs.bagdetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading >
      <DataEntry id="baginfo" >
        <InventoryFields currData={currData} setCurrData={setCurrData} />
        <BagFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="bagdetails" >
        <BagDetailFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftShell;