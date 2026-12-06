import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  ObjectDetailFields,
} from 'components/input/excavation/PotteryObjectFields';
import { LeftStack, DataEntry, RightStack, LazySheet } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { BagPhotos } from 'components/sheets/excavation/Media';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import Audit from 'components/sheets/excavation/Audit';
import { SherdEditTable } from 'components/sheets/excavation/bag/EditTables';

const LeftPottery = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.pottery');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_pottery',
    editTable: canEdit ? 'edit_object_pottery' : undefined
  });

  const leftMenuItems = [
    menuDefs.objectinfo,
    menuDefs.objectanalysis,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="objectinfo" rolling >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="objectanalysis" >
        <ObjectDetailFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export const RightPottery = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('analysis.pottery');
  const rightMenuItems = [
    menuDefs.table,
    menuDefs.images,
    menuDefs.biblio,
    menuDefs.audit,
  ];

  const bagData = currData?.parent ? { uuid: currData.parent } : null;

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <SherdEditTable currData={bagData} />
      <LazySheet id="images">
        <BagPhotos parent={'bag'} uuid={currData?.parent} />
      </LazySheet>
      <LazySheet id="biblio">
        <Bibliography currData={currData} setCurrData={canEdit ? setCurrData : undefined} parent={'bag'} />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'pottery'} />
      </LazySheet>
    </RightStack>
  );
};

export default LeftPottery