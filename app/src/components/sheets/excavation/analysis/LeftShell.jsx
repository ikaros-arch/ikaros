import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  ObjectDetailFields,
} from 'components/input/excavation/ShellFields';
import { RightStack, LazySheet, LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { FindPhotos } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';
import { ShellEditTable } from 'components/sheets/excavation/bag/EditTables';


const LeftShell = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.shell');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_shell',
    editTable: canEdit ? 'edit_object_shell' : undefined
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

export const RightShell = ({ currData }) => {
  const { canEdit } = useMenuAccess('analysis.shell');
  const rightMenuItems = [
    menuDefs.table,
    menuDefs.images,
    menuDefs.audit,
  ];

  // Pass a synthetic bag object so ShellEditTable loads siblings by parent bag uuid.
  const bagData = currData?.parent ? { uuid: currData.parent } : null;

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <ShellEditTable currData={bagData} />
      <LazySheet id="images">
        <FindPhotos
          parent={'artefact'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'shell'}
        />
      </LazySheet>
    </RightStack>
  );
};

export default LeftShell;
