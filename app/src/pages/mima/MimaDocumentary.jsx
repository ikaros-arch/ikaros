import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import useCrudActions from '@/hooks/useCrudActions';
import { EntryNavigator } from 'components/buttons/EntryNavigator';
import DocFields from 'components/input/mima/DocFields';
import TableDrawer from 'components/layout/TableDrawer';
import { colDef } from '@/helpers/renderers';
import { ViewMap } from 'components/sheets/mima/MimaMap';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import Relationships from 'components/sheets/mima/MimaRels';
import { Images, Documents, Links, Threed } from 'components/sheets/mima/MimaResources';
import Audit from 'components/sheets/mima/MimaAudit';
import { PageContent, HalfPage, LeftStack, RightStack, ViewStack, DataView, DataEntry } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import {
  IdFields,
  InventoryFields,
  DatingFields,
  PrisonFields,
  AMIFields,
  BookFields,
  OriginalTextFields,
  TranslationFields,
  CommentaryFields,
  CopyrightFields
} from 'components/input/mima/CommonFields';
import { DocumentaryIcon } from 'components/LocalIcons';
import PageHeader from 'components/layout/PageHeader';
import { handleInputChange } from 'helpers/buttonActions';

const apiTable = 'v_documentary';
const editTable = 'edit_documentary';
const listTable = 'list_documentary';
const idCol = 'entry_id';

const LeftHalf = ({ currData, setCurrData }) => {
  const leftMenuItems = [
    menuDefs.info,
    menuDefs.translation,
    menuDefs.original,
    menuDefs.commentary,
    menuDefs.copyright
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} >
      <DataEntry id="info" rolling >
        <IdFields currData={currData} setCurrData={setCurrData} />
        <InventoryFields currData={currData} setCurrData={setCurrData}/>
        <DocFields currData={currData} setCurrData={setCurrData} />
        <DatingFields currData={currData} setCurrData={setCurrData} />
        <PrisonFields currData={currData} setCurrData={setCurrData} />
        <AMIFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="translation" rolling >
        <TranslationFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="original" rolling >
        <OriginalTextFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="commentary" >
        <CommentaryFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      {false &&
      <DataEntry id="book">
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
        <DocFields currData={currData} />
        <DatingFields currData={currData} />
        <PrisonFields currData={currData} />
        <AMIFields currData={currData} />
        <TranslationFields currData={currData} />
        <OriginalTextFields currData={currData} />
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

  // Build base menu items
  const rightMenuItems = useMemo(() => {
    const items = [
      menuDefs.images,
      menuDefs.viewmap,
      menuDefs.links,
      menuDefs.documents,
      menuDefs.biblio,
      menuDefs.threed,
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
      <Images parent={'documentary'} />
      <ViewMap
        currData={currData}
        setCurrData={editMode ? setCurrData : null}
        parent={'documentary'}
      />
      <Links parent={'documentary'} />
      <Documents parent={'documentary'} />
      <Bibliography
        currBiblio={currBiblio}
        currUUID={currUUID}
        updateParent={updateData}
        parent={'documentary'}
      />
      <Threed currUUID={currUUID} parent={'documentary'} />
      { userRole !== 'anonymous' && (
        <Relationships
          currUUID={currUUID}
          parent={'documentary'}
        />
      )}
      {userRole === 'admin' && (
        <Audit parent={'documentary'} />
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

const Documentary = () => {
  let { id } = useParams(); // Grabs the entryID from the URL
  console.log("Render Documentary");

  const currData = useStore(state => state.currDoc);
  const setCurrData = useStore(state => state.setCurrDoc);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
  const setCurrEntryId = useStore(state => state.setCurrEntryId);
  const editMode = useStore(state => state.editMode);
  const userRole = useStore(state => state.userRole);

  const [dataForDb, setDataForDb] = useState(null);

  const navigate = useNavigate();

  //Preparing object for writing to database
  useEffect(() => {
    if (currData) {
      const { index_topic_names, keyword_names, tag_names, prison_type_name, links, doc_support_name, doc_type_name, geom, placename, place_authority, ...preppedData } = currData;
      setDataForDb(preppedData);
    }
    if (currData?.uuid && currData.uuid !== storedUuid) {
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
    colDef.inventory,
    colDef.publications,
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
        IconComponent={DocumentaryIcon}
        title="Documentary Sources"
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

export default Documentary;
