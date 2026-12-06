import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import {
  DescriptionFields
} from 'components/input/excavation/CommonFields';
import {
  InventoryFields,
  BagFields
} from 'components/input/excavation/BagFields';
import { RightStack, LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import { BagPhotos } from 'components/sheets/excavation/Media';
import { EditRelationships } from "components/sheets/excavation/Relationships";
import Audit from 'components/sheets/excavation/Audit';
import ItemStorage, { useStorageMenu } from 'components/sheets/excavation/apothiki/ItemStorage';
import { ObsidianEditTable } from 'components/sheets/excavation/bag/EditTables';


export const LeftObsidian = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('bag.obsidian', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_bag_obsidian',
    editTable: canEdit ? 'edit_bag_obsidian' : undefined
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
      </DataEntry>
    </LeftStack>
  );
};

export const RightObsidian = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('bag.obsidian', currData);
  const storageMenu = useStorageMenu();
  const staticTable = 'list_trenches';

  const rightMenuItems = [
    menuDefs.table,
    menuDefs.map,
    menuDefs.images,
    ...storageMenu,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <ObsidianEditTable
        currData={currData}
      />
      <RelatedContextMap currData={currData} />
      <EditRelationships
        currData={currData}
        parent={'obsidian'}
      />
      <BagPhotos
        parent={'bag'}
      />
      {storageMenu.length > 0 && <ItemStorage currData={currData} kind="bag" />}
      <Audit
        parent={'obsidian'}
      />
    </RightStack>
  );
};
