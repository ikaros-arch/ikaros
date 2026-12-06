import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import useCrudActions from '@/hooks/useCrudActions';
import { useDataLoader } from 'hooks/useDataLoader';
import { EntryNavigator } from 'components/buttons/EntryNavigator';
import LitFields from 'components/input/mima/LitFields';
import TableDrawer from 'components/layout/TableDrawer';
import { colDef, standardColDef } from '@/helpers/renderers';
import { ViewMap } from 'components/sheets/mima/MimaMap';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import { Images, Documents, Links } from 'components/sheets/mima/MimaResources';
import Relationships from 'components/sheets/mima/MimaRels';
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
  TranslationFields,
  OriginalTextFields,
  CommentaryFields,
  CopyrightFields
} from 'components/input/mima/CommonFields';
import { LiteraryIcon } from 'components/LocalIcons';
import PageHeader from 'components/layout/PageHeader';
import { handleInputChange } from 'helpers/buttonActions';

const apiTable = 'v_literary';
const editTable = 'edit_literary';
const listTable = 'list_literary';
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
        <LitFields currData={currData} setCurrData={setCurrData} />
        <DatingFields currData={currData} setCurrData={setCurrData} />
        <PrisonFields currData={currData} setCurrData={setCurrData} />
        <AMIFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="translation" rolling >
        <TranslationFields currData={currData} setCurrData={setCurrData} />
      </DataEntry>
      <DataEntry id="original" rolling >
        <OriginalTextFields currData={currData} setCurrData={setCurrData} />
        <InventoryFields currData={currData} setCurrData={setCurrData}/>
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
        <LitFields currData={currData} />
        <DatingFields currData={currData} />
        <PrisonFields currData={currData} />
        <AMIFields currData={currData} />

        <TranslationFields currData={currData} />
        <OriginalTextFields currData={currData} />
        <InventoryFields currData={currData} />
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
    menuDefs.links,
    menuDefs.documents,
    menuDefs.biblio,
    menuDefs.viewmap,
    menuDefs.images,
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
      <Links
        parent={'literary'}
      />
      <Documents
        parent={'literary'}
      />
      <Bibliography
        currBiblio={currBiblio}
        currUUID={currUUID}
        updateParent={updateData}
        parent={'literary'}
      />
      <ViewMap
        currData={currData}
        setCurrData={editMode ? setCurrData : null}
        parent={'literary'}
      />
      <Images
        parent={'literary'}
      />
      { userRole !== 'anonymous' && (
        <Relationships
          currUUID={currUUID}
          parent={'literary'}
        />
      )}
      { userRole === 'admin' && (
        <Audit parent={'literary'} />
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

const Literary = () => {
  let { id } = useParams(); // Grabs the entryID from the URL
  console.log("Render Literary");

  const currData = useStore(state => state.currLit);
  const setCurrData = useStore(state => state.setCurrLit);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const storedUuid = useStore(state => state.currUuid);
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
    };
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
    standardColDef('lit_author', 'Author', 2),
    colDef.placeName,
    standardColDef('lit_doc', 'Document', 2),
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
        IconComponent={LiteraryIcon}
        title="Literary Sources"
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

export default Literary;
