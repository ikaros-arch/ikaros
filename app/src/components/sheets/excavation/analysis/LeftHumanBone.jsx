import React, { useEffect, useState } from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  ObjectDetailFields,
} from 'components/input/excavation/HumanBoneFields';
import { LeftStack, DataEntry, RightStack, LazySheet, ScrollSheet } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';
import { ViewTable } from 'components/layout/Table';
import { useDataLoader } from 'hooks/useDataLoader';
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import { BagPhotos } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';


const LeftHumanBone = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.humanbone');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_bone_human',
    editTable: canEdit ? 'edit_object_bone_human' : undefined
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

export default LeftHumanBone;

const boneListColumns = [
  colDef.uuid,
  linkColDef('uuid', null, '/Analysis/HumanBone/'),
  standardColDef('bag', 'Bag', 1),
  standardColDef('bone_name', 'Bone', 2),
  standardColDef('body_side', 'Side', 1),
  standardColDef('bone_quantity', 'Qty', 1),
  standardColDef('bone_length', 'Length', 1),
  standardColDef('status', 'Status', 1),
];

// Fetches context_uuid from the bag's first bone record, then lists
// all bone objects in that context.
const ContextBoneList = ({ bagUuid }) => {
  const [listQuery, setListQuery] = useState(null);
  const { loadAllData } = useDataLoader();

  useEffect(() => {
    if (!bagUuid) return;
    loadAllData(
      `list_object_bone_human?bag_uuid=eq.${bagUuid}&select=context_uuid&limit=1`,
      (data) => {
        const contextUuid = data?.[0]?.context_uuid;
        if (contextUuid) {
          setListQuery(`list_object_bone_human?context_uuid=eq.${contextUuid}`);
        }
      }
    );
  }, [bagUuid]);

  return (
    <ScrollSheet id="table" heading="Human Bone in context">
      <ViewTable columns={boneListColumns} listTable={listQuery} />
    </ScrollSheet>
  );
};

export const RightHumanBone = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('analysis.humanbone');

  const rightMenuItems = [
    menuDefs.table,
    menuDefs.map,
    menuDefs.images,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <ContextBoneList bagUuid={currData?.parent} />
      <LazySheet id="map">
        <RelatedContextMap currData={currData} />
      </LazySheet>
      <LazySheet id="images">
        <BagPhotos parent={'bag'} />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'human_bone'} />
      </LazySheet>
    </RightStack>
  );
};
