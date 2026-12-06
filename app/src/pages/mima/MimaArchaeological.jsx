import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import { EntryNavigator } from 'components/buttons/EntryNavigator';
import ArchFields from 'components/input/mima/ArchFields';
import TableDrawer from 'components/layout/TableDrawer';
import { colDef } from '@/helpers/renderers';
import { ViewMap } from 'components/sheets/mima/MimaMap';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import { Images, Documents, Links, Threed } from 'components/sheets/mima/MimaResources';
import Relationships from 'components/sheets/mima/MimaRels';
import Audit from 'components/sheets/mima/MimaAudit';
import { PageContent, HalfPage, LeftStack, RightStack, ViewStack, DataView, DataEntry } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import {
  IdFields,
  DatingFields,
  PrisonFields,
  AMIFields,
  CommentaryFields,
  CopyrightFields
} from 'components/input/mima/CommonFields';
import { ArchIcon } from 'components/LocalIcons';
import PageHeader from 'components/layout/PageHeader';
import { handleInputChange } from 'helpers/buttonActions';

const apiTable = 'v_archaeological';
const editTable = 'edit_archaeological';
const listTable = 'list_archaeological';
const idCol = 'entry_id';

const LeftHalf = ({ currData, setCurrData }) => {
  const leftMenuItems = [
    menuDefs.info,
    menuDefs.commentary,
    { iconClass: 'fa fa-tags fa-fw', scrollTarget: 'arch', title: 'Field data' },
    menuDefs.copyright
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} >
      <DataEntry id="info" rolling >
        <IdFields currData={currData} setCurrData={setCurrData}/>
      </DataEntry>
      <DataEntry id="commentary" rolling >
        <CommentaryFields currData={currData} setCurrData={setCurrData} />
      </DataEntry> 
      <DataEntry id="arch" >
        <ArchFields currData={currData} setCurrData={setCurrData} />
        <DatingFields currData={currData} setCurrData={setCurrData} />
        <PrisonFields currData={currData} setCurrData={setCurrData} />
        <AMIFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="copyright" >
        <CopyrightFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
    </LeftStack>
  );
};

const ViewLeftHalf = ({ currData }) => {
  return (
    <ViewStack currData={currData} >
      <DataView id="info" rolling >
        <IdFields currData={currData} />
        <CommentaryFields currData={currData} />
        <ArchFields currData={currData} />
        <DatingFields currData={currData} />
        <PrisonFields currData={currData} />
        <AMIFields currData={currData} />
        <CopyrightFields currData={currData} />
      </DataView>
    </ViewStack>
  );
}

const RightHalf = ({ currData, setCurrData, userRole }) => {
  const currUUID = useMemo(() => currData?.uuid, [currData?.uuid]);
  const currBiblio = useMemo(() => currData?.bibliography, [currData?.bibliography]);
  const editMode = useStore(state => state.editMode);

  // Build base menu items (without disabled flags)
  const rightMenuItems = React.useMemo(() => {
    const items = [
    menuDefs.viewmap,
    menuDefs.threed,
    menuDefs.links,
    menuDefs.images,
    menuDefs.documents,
    menuDefs.biblio,
    ];
    if (userRole !== 'anonymous') items.push(menuDefs.rel);
    if (userRole === 'admin') items.push(menuDefs.audit);
    return items;
  }, [userRole]);

  const updateData = (bibliography) => {
    const newData = {
      target: {
        name: "bibliography",
        value: bibliography
      }
    }
    handleInputChange(newData, currData, setCurrData);
  }

  const children = (
    <>
      <ViewMap
        currData={currData}
        setCurrData={editMode ? setCurrData : null}
        parent={'archaeological'}
      />
      <Threed
        parent={'archaeological'}
      />
      { userRole !== 'anonymous' && (
        <Relationships
          currUUID={currUUID}
          parent={'archaeological'}
        />
      )}
      <Links
        parent={'archaeological'}
      />
      <Images
        parent={'archaeological'}
      />
      <Documents
        parent={'archaeological'}
      />
      <Bibliography
        currBiblio={currBiblio}
        currUUID={currUUID}
        updateParent={updateData}
        parent={'archaeological'}
      />
      { userRole === 'admin' && (
        <Audit parent={'archaeological'}/>
      )}
    </>
  );

  return editMode ? (
    <RightStack currData={currData} menuItems={rightMenuItems}>
      {children}
    </RightStack>
  ) : (
    <ViewStack currData={currData} menuItems={rightMenuItems} right>
      {children}
    </ViewStack>
  );
};

const Archaeological = () => {
  let { id } = useParams(); // Grabs the entryID from the URL
  console.log("Render Archaeological");

  const currData = useStore(state => state.currArch);
  const setCurrData = useStore(state => state.setCurrArch);
  const storedUuid = useStore(state => state.currUuid);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const setCurrEntryId = useStore(state => state.setCurrEntryId);
  const [dataForDb, setDataForDb] = useState(null);
  const editMode = useStore(state => state.editMode);
  const userRole = useStore(state => state.userRole);

  const navigate = useNavigate();

  //Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      const { index_topic_names, keyword_names, tag_names, prison_type_name, links, geom, placename, place_authority, ...preppedData } = currData;
      setDataForDb(preppedData);
    }
    if (currData?.uuid && currData.uuid !== storedUuid) {
      console.log("Set UUID: " + currData.uuid);
      // console.log("Stored UUID: " + storedUuid);
      setCurrUuid(currData.uuid);
      setCurrEntryId(currData.entry_id);
    }
  }, [currData]);

  const { loadCurrData } = useDataLoader();
  useEffect(() => {
    loadCurrData(id, apiTable, currData, setCurrData, idCol);
  }, [id]);

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: dataForDb,
    viewTable: apiTable,
    editTable: editTable
  });

  const listColumns = [
    colDef.uuid,
    colDef.id,
    colDef.entryName,
    colDef.placeName,
    colDef.dateStart,
    colDef.dateEnd,
  ];
  if (false) {
    listColumns.push(colDef.completeBool, colDef.visitedBool, colDef.indexTopics,
    colDef.tags);
  }

  return (
    <>
      <PageHeader
        IconComponent={ArchIcon}
        title="Archaeological Sources"
        currData={currData}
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
          <RightHalf currData={currData} setCurrData={setCurrData} userRole={userRole} />
        </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={listTable}
        idCol={idCol}
      />
      <EntryNavigator
        navigate={navigate}
        entryId={id}
      />
    </>
  );
};

export default Archaeological;
