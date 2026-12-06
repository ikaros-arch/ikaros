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
  SurfaceShapeFields,
  TruncationFields,
  PotInterpretationFields,
} from 'components/input/excavation/ContextFields';
import { useMenuAccess } from 'hooks/useMenuAccess';
import useCrudActions from 'hooks/useCrudActions';

const apiTable = 'edit_context_surface';

const LeftSurface = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('context.surface', currData);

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
    menuDefs.shape,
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
        <TruncationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="shape" >
        <SurfaceShapeFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="interpretation" >
        <InterpretationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftSurface;