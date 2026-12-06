import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useStore } from '@/stores/store';
import TableDrawer from 'components/layout/TableDrawer';
import { ReadMap } from 'components/sheets/mima/MimaMap';
import { makeRequest } from 'services/query';
import { Threed } from 'components/sheets/mima/Mima3d';
import { MapIcon } from 'components/LocalIcons';
import { FullPage, PageContent } from 'components/layout/Sheets';
import { NavRight, menuDefs } from 'components/layout/NavMenu';
import { colDef, standardColDef, jsonColDef, linkColDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';

const apiTable = 'v_place'

const Map = () => {
  let { id } = useParams(); // Grabs the entryID from the URL
  console.log("Render Map")
  const [places, setPlaces] = useState([]);
  const setCurrEntryId = useStore(state => state.setCurrEntryId);
  const editMode = useStore(state => state.editMode);

  useEffect(() => {
    const getData = async () => {
      const data = await makeRequest('get', `${apiTable}`, {}, {});
      setPlaces(data);
    };
    getData();
    console.log("Places loaded.")
  }, []);

  useEffect(() => {
    if (id){
      setCurrEntryId(id);
    }
  }, [id]);

  const listColumns = [
    linkColDef(),
    standardColDef('name', 'Name'),
    standardColDef('name_modern', 'Modern Name'),
    standardColDef('place_type', 'Type'),
    colDef.authorities,
    colDef.related_records,
    jsonColDef('geojson', 'GeoJSON', 3),
  ]

  const rightMenuItems = [
    menuDefs.map,
    menuDefs.threed,
  ];

  return (
    <>
      <PageHeader
        IconComponent={MapIcon}
        title="Map"
      />
      <PageContent>
        <FullPage>
          <ReadMap currPlace={id} allPlaces={places} parent={'map'} />
          { editMode && (
            <Threed />
          )}
        </FullPage>
      </PageContent>
      { editMode && (
        <NavRight menuItems={rightMenuItems} />
      )}
      <TableDrawer
        columns={listColumns}
        listTable={apiTable}
        viewTable
      />
    </>
  );
};

export default Map;
