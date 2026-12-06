import React, { useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import {
  MediaInventoryFields,
  MetadataFields,
  ParentFields,
  ResourceFields
} from 'components/input/MediaFields';
import MediaViewer from 'components/visualisations/MediaViewer';
import TableDrawer from 'components/layout/TableDrawer';
import { standardColDef } from '@/helpers/renderers';
import Audit from 'components/sheets/mima/MimaAudit';
import { MediaIcon } from 'components/LocalIcons';
import { Threed } from 'components/sheets/mima/Mima3d';
import { PageContent, HalfPage, LeftStack, DataEntry, ScrollSheet, ViewStack, DataView } from 'components/layout/Sheets';
import PageHeader from 'components/layout/PageHeader';
import { ReadMap } from 'components/sheets/mima/MimaMap';
import { NavRight, menuDefs } from 'components/layout/NavMenu';


const LeftHalf = ({ currData, setCurrData }) => {

  return (
    <LeftStack currData={currData} >
      <DataEntry id="form" >
        <MediaInventoryFields currData={currData} setCurrData={setCurrData} />
        <MetadataFields currData={currData} setCurrData={setCurrData} />
        <ParentFields currData={currData} setCurrData={setCurrData} />
        <ResourceFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const ViewLeftHalf = ({ currData }) => {

  return (
    <ViewStack currData={currData} >
      <DataView id="form" >
        <MediaInventoryFields currData={currData} />
        <MetadataFields currData={currData} />
        <ParentFields currData={currData} />
        <ResourceFields currData={currData} />
      </DataView>
    </ViewStack>
  );
};

const Media = () => {
  console.log("Render Media");
  let { id } = useParams(); // Grabs the entryID from the URL

  const currData = useStore(state => state.currMedia);
  const setCurrData = useStore(state => state.setCurrMedia);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
  const userRole = useStore(state => state.userRole);
  const editMode = useStore(state => state.editMode);

  const currPlace = useMemo(() => currData?.geom, [currData?.geom]);

  const idCol = 'uuid';
  const apiTable  = userRole === 'anonymous' ? 'edit_media_restricted' : 'edit_media';
  const listTable = userRole === 'anonymous' ? 'list_media_restricted' : 'list_media';

  useEffect(() => {
    if (currData?.uuid && currData.uuid !== storedUuid) {
      setCurrUuid(currData.uuid);
    };
  }, [currData]);

  const { loadCurrData } = useDataLoader();
  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData, idCol);
  }, [id]);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: apiTable
  });

  const listColumns = [
    standardColDef('title', 'Title'),
    standardColDef('media_type', 'Type'),
    standardColDef('parent_type', 'Parent Type'),
    standardColDef('parent', 'Parent'),
    standardColDef('link', 'Link'),
  ]

  const rightMenuItems = [
    menuDefs.viewer,
  ];
  if (currPlace) {
    rightMenuItems.push(menuDefs.map);
  }
  if (userRole === 'admin') {
    rightMenuItems.push(menuDefs.audit);
  }

  return (
    <>
      <PageHeader
        IconComponent={MediaIcon}
        title="Media"
      />
      <PageContent>
        <HalfPage>
          { editMode ? (
            <LeftHalf currData={currData} setCurrData={setCurrData} />
          ) : (
            <ViewLeftHalf currData={currData} />
          )}
        </HalfPage>
        <HalfPage>
          { currData?.media_type === '06483fe6-591c-4c49-81fd-c820fa280689' ?
            <Threed 
              currData={currData}
              parent={'media'}
            /> :
            <ScrollSheet id="viewer" scrollable >
              <MediaViewer
                currData={currData}
                parent={'media'}
              />
            </ScrollSheet>
          }
{ currPlace && (
          <ReadMap
            currPlace={currPlace}
            parent={'media'}
          />
)}
{ userRole === 'admin' && (
          <Audit
            parent={'media'}
          />
)}
{ rightMenuItems.length > 1 && (
          <NavRight menuItems={rightMenuItems} />
        )}
      </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={listTable}
      />
    </>
  );
};

export default Media;
