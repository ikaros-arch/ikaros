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
import { HumanBoneEditTable } from 'components/sheets/excavation/bag/EditTables';


export const LeftHumanBone = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('bag.humanbone', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_bag_bone_human',
    editTable: canEdit ? 'edit_bag_bone_human' : undefined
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

export const RightHumanBone = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('bag.humanbone', currData);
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
      <HumanBoneEditTable
        currData={currData}
      />
      <RelatedContextMap currData={currData} />
      <EditRelationships
        currData={currData}
        parent={'human_bone'}
      />
      <BagPhotos
        parent={'bag'}
      />
      {storageMenu.length > 0 && <ItemStorage currData={currData} kind="bag" />}
      <Audit
        parent={'human_bone'}
      />
    </RightStack>
  );
};
