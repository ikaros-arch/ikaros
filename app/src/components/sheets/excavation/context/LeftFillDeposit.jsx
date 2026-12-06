import React from 'react';
import { useParams } from 'react-router-dom';

import { menuDefs } from 'components/layout/NavMenu';
import { LeftStack, DataEntry } from "components/layout/Sheets";
import { useMenuAccess } from 'hooks/useMenuAccess';
import useCrudActions from 'hooks/useCrudActions';
import {
  DescriptionFields,
  InterpretationFields,
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  CommonContextFields,
  SlopeDescriptionFields,
  SoilColourFields,
  CompositionCompactionFields,
  SoilInclusionsFields,
  PotInterpretationFields,
  MicromorphologyFields,
  ContextDescriptionFields
} from 'components/input/excavation/ContextFields';

const apiTable = 'edit_context_filldeposit';

const typeToMenuId = {
  fill: 'context.fill',
  deposit: 'context.deposit',
  gravefill: 'context.gravefill',
};

const LeftFillDeposit = ({ currData, setCurrData, NewComp }) => {
  const { type } = useParams();
  const menuId = typeToMenuId[type?.toLowerCase()] || 'context';
  const { canEdit, canCreate } = useMenuAccess(menuId, currData);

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
    { iconClass: 'fa fa-tint fa-fw',         scrollTarget: 'morphology',  title: 'Morphology' },
    { iconClass: 'fa fa-th-large fa-fw',     scrollTarget: 'inclusions',  title: 'Inclusions' },
    { iconClass: 'fa fa-file-text-o fa-fw',  scrollTarget: 'contextdesc', title: 'Context Description' },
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
        <MicromorphologyFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="morphology" >
        <SlopeDescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <SoilColourFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <CompositionCompactionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="inclusions" >
        <SoilInclusionsFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="contextdesc" >
        <ContextDescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="interpretation" >
        <InterpretationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftFillDeposit