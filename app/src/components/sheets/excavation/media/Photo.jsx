import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  FieldPhotoFields,
  FindPhotoFields,
  MediaFields,
  DescriptionFields
} from 'components/input/excavation/MediaFields';
import { RightStack, LazySheet, LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

import MediaMap from 'components/sheets/excavation/map/MediaMap';
import { SingleResource } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';

export const LeftFieldPhoto = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('media.field', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photo_field',
    editTable: canEdit ? 'edit_photo_field' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.gendesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <MediaFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <FieldPhotoFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export const LeftFindPhoto = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('media.find', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photo_find',
    editTable: canEdit ? 'edit_photo_find' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.gendesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <MediaFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <FindPhotoFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export const LeftBagPhoto = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('media.bag', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photo_bag',
    editTable: canEdit ? 'edit_photo_bag' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.photodetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <MediaFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="photodetails" >
      </DataEntry>
    </LeftStack>
  );
};

export const LeftVesselPhoto = ({ currData, setCurrData, NewComp }) => {
  const { canEdit, canCreate } = useMenuAccess('media.vessel', currData);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photo_vessel',
    editTable: canEdit ? 'edit_photo_vessel' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.photodetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} canCreate={canCreate} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <MediaFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} subtype="vessel" />
      </DataEntry>
      <DataEntry id="photodetails" >
      </DataEntry>
    </LeftStack>
  );
};

export const RightPhoto = ({ currData, setCurrData, parent }) => {
  const { canEdit } = useMenuAccess(`media.${parent}`);
  const rightMenuItems = [
    menuDefs.images,
    menuDefs.map,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <SingleResource
        currData={currData}
        setCurrData={canEdit ? setCurrData : undefined}
        index={currData?.identifier}
        type="images"
        subtype={parent}
        editTable={`edit_photo_${parent}`}
      />
      <LazySheet id="map">
        <MediaMap
          currData={currData}
          parent={parent}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'photo'}
        />
      </LazySheet>
    </RightStack>
  );
};