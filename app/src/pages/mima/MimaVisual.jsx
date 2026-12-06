import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import { EntryNavigator } from 'components/buttons/EntryNavigator';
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
  InventoryFields,
  DatingFields,
  AMIFields,
  BookFields,
  CommentaryFields,
  CopyrightFields
} from 'components/input/mima/CommonFields';
import VisFields from 'components/input/mima/VisFields';
import { VisualIcon } from 'components/LocalIcons';
import PageHeader from 'components/layout/PageHeader';
import { handleInputChange } from 'helpers/buttonActions';

const apiTable = 'v_visual';
const editTable = 'edit_visual';
const listTable = 'list_visual';
const idCol = 'entry_id';

const LeftHalf = ({ currData, setCurrData }) => {
  const leftMenuItems = [
    menuDefs.info,
    menuDefs.commentary,
    menuDefs.copyright
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} >
      <DataEntry id="info" rolling >
        <IdFields currData={currData} setCurrData={setCurrData} />
        <InventoryFields currData={currData} setCurrData={setCurrData}/>
        <VisFields currData={currData} setCurrData={setCurrData} />
        <DatingFields currData={currData} setCurrData={setCurrData} />
        <AMIFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="commentary" >
        <CommentaryFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      {false &&
      <DataEntry id="book" >
        <BookFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      }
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
        <InventoryFields currData={currData} />
        <VisFields currData={currData} />
        <DatingFields currData={currData} />
        <AMIFields currData={currData} />
        <CommentaryFields currData={currData} />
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
    menuDefs.images,
    menuDefs.threed,
    menuDefs.viewmap,
    menuDefs.links,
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
      <Images
        parent={'visual'}
      />
      <Threed 
        currUUID={currUUID}
        parent={'visual'}
      />
      <ViewMap
        currData={currData}
        setCurrData={editMode ? setCurrData : null}
        parent={'visual'}
      />
      { userRole !== 'anonymous' && (
        <Relationships
          currUUID={currUUID}
          parent={'visual'}
        />
      )}
      <Links
        parent={'visual'}
      />
      <Documents
        parent={'visual'}
      />
      <Bibliography
        currBiblio={currBiblio}
        currUUID={currUUID}
        updateParent={updateData}
        parent={'visual'}
      />
      { userRole === 'admin' && (
        <Audit parent={'visual'}/>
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

const Visual = () => {
  let { id } = useParams(); // Grabs the entryID from the URL
  console.log("Render Visual");

  const currData = useStore(state => state.currViz);
  const setCurrData = useStore(state => state.setCurrViz);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
  const editMode = useStore(state => state.editMode);
  const userRole = useStore(state => state.userRole);
  const [dataForDb, setDataForDb] = useState(null);

  const navigate = useNavigate();

  //Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      const { index_topic_names, keyword_names, tag_names, prison_type_name, links, geom, placename, place_authority, ...preppedData } = currData;
      setDataForDb(preppedData);
    };
    if (currData?.uuid && currData.uuid !== storedUuid) {
      setCurrUuid(currData.uuid);
    };
  }, [currData]); // This effect runs whenever `currData` changes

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
    colDef.inventory,
    colDef.dateStart,
    colDef.dateEnd,
  ];
  if (false) {
    listColumns.push(colDef.completeBool, colDef.indexTopics,
    colDef.tags);
  }
  return (
    <>
      <PageHeader
        IconComponent={VisualIcon}
        title="Visual Sources"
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

export default Visual;
