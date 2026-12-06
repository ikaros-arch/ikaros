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
import { RightStack, LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import { BagPhotos } from 'components/sheets/excavation/Media';
import { EditRelationships } from "components/sheets/excavation/Relationships";
import Audit from 'components/sheets/excavation/Audit';
import ItemStorage, { useStorageMenu } from 'components/sheets/excavation/apothiki/ItemStorage';
import { ShellEditTable } from 'components/sheets/excavation/bag/EditTables';


export const LeftShell = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('bag.shell', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_bag_shell',
    editTable: canEdit ? 'edit_bag_shell' : undefined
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

export const RightShell = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('bag.shell', currData);
  const storageMenu = useStorageMenu();

  const rightMenuItems = [
    menuDefs.table,
    menuDefs.map,
    menuDefs.images,
    ...storageMenu,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <ShellEditTable
        currData={currData}
      />
      <RelatedContextMap currData={currData} />
      <EditRelationships
        currData={currData}
        parent={'shell'}
      />
      <BagPhotos
        parent={'bag'}
      />
      {storageMenu.length > 0 && <ItemStorage currData={currData} kind="bag" />}
      <Audit
        parent={'shell'}
      />
    </RightStack>
  );
};
