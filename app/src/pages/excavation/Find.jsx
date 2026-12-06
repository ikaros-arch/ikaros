import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import {
  FindFields,
  InventoryFields,
  FindDimensionsFields,
  SpecialistFields,
} from 'components/input/excavation/FindFields';
import {
  DescriptionFields
} from 'components/input/excavation/CommonFields';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef, dateColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { menuDefs } from 'components/layout/NavMenu';
import FindMap from 'components/sheets/excavation/map/FindMap';
import { BibliographyFields } from 'components/input/excavation/BibliographyFields';
import { Threed } from 'components/sheets/mima/Mima3d';
import { FindPhotos, FieldPhotos } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';
import ItemStorage, { useStorageMenu } from 'components/sheets/excavation/apothiki/ItemStorage';
import { PageContent, HalfPage, LazySheet, LeftStack, DataEntry, RightStack } from "components/layout/Sheets";
import { ViewRelationships } from "components/sheets/excavation/Relationships";
import { FindIcon } from 'components/LocalIcons';


const LeftHalf = ({ currData, setCurrData, readOnly }) => {

  const leftMenuItems = [
    menuDefs.contextinfo,
    menuDefs.gendesc,
    menuDefs.spesdesc,
    menuDefs.physdesc,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} readOnly={readOnly} >
      <DataEntry id="contextinfo" >
        <InventoryFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
        <FindFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
      <DataEntry id="gendesc" >
        <DescriptionFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
      <DataEntry id="spesdesc" >
        <SpecialistFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
      <DataEntry id="physdesc" >
        <FindDimensionsFields currData={currData} setCurrData={readOnly ? undefined : setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const RightHalf = ({ currData, setCurrData, readOnly }) => {
  const storageMenu = useStorageMenu();
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.rel,
    menuDefs.images,
    menuDefs.biblio,
    ...storageMenu,
    menuDefs.audit,
    menuDefs.threed,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} >
      <FindMap currData={currData} />
      <LazySheet id="rel">
        <ViewRelationships
          currData={currData}
          parent={'find'}
        />
      </LazySheet>
      <LazySheet id="images">
        <FindPhotos
          parent={'find'}
        />
        <FieldPhotos
          parent={'find'}
          title="Field Photos (in situ)"
        />
      </LazySheet>
      <LazySheet id="biblio">
        <BibliographyFields
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'find'}
        />
      </LazySheet>
      {storageMenu.length > 0 && (
        <LazySheet id="storage">
          <ItemStorage currData={currData} kind="find" />
        </LazySheet>
      )}
      <LazySheet id="audit">
        <Audit
          parent={'find'}
        />
      </LazySheet>
      <LazySheet id="threed">
        <Threed
          currData={currData}
          setCurrData={readOnly ? undefined : setCurrData}
          parent={'find'}
        />
      </LazySheet>
    </RightStack>
  );
};


const Find = () => {
  let { id } = useParams(); // Grabs the uuid from the URL
  console.log("Render Find");
  const currData = useStore(state => state.currFind);
  // The record: offline, a find created offline stays editable until it syncs (Phase I.2).
  const { canEdit } = useMenuAccess('find', currData);
  const setCurrData = useStore(state => state.setCurrFind);
  const setCurrUuid = useStore(state => state.setCurrUuid);

  const { loadCurrData } = useDataLoader();
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_find',
    editTable: canEdit ? 'edit_find' : undefined
  });

  //Preparing object for writing to database
  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData]); // This effect runs whenever `currData` changes

  const apiTable = 'edit_find'

  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData);
  }, [id]);

  const listColumns = [
    colDef.uuid,
    standardColDef('identifier', 'Id'),
    standardColDef('artefact_category', 'Category', 2),
    standardColDef('context', 'Context', 2),
    standardColDef('trench', 'Trench', 2),
    standardColDef('phase', 'Phase', 2),
    dateColDef('created_at', 'Created', 'dateTime'),
    standardColDef('status', 'Status')
  ];

  return (
    <>
      <PageHeader
        IconComponent={FindIcon}
        title="Find Data"
        currData={currData}
        listTable={'list_finds'}
      />
      <PageContent>
        <HalfPage>
          <LeftHalf currData={currData} setCurrData={setCurrData} readOnly={!canEdit} />
        </HalfPage>
        <HalfPage>
          <RightHalf currData={currData} setCurrData={setCurrData} readOnly={!canEdit} />
        </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={'list_finds'}
      />
    </>
  );
};

export default Find;
