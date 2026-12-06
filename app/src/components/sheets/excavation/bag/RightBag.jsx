import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { RightStack, ScrollSheet, LazySheet } from 'components/layout/Sheets';
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import { BagPhotos } from 'components/sheets/excavation/Media';
import { ViewRelationships } from "components/sheets/excavation/Relationships";
import Audit from 'components/sheets/excavation/Audit';
import ItemStorage, { useStorageMenu } from 'components/sheets/excavation/apothiki/ItemStorage';
import { SherdEditTable } from '@/components/sheets/excavation/bag/EditTables';
import { useMenuAccess } from 'hooks/useMenuAccess';

const RightBag = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('bag', currData);
  const storageMenu = useStorageMenu();

  const rightMenuItems = [
    menuDefs.table,
    menuDefs.map,
    menuDefs.rel,
    menuDefs.images,
    menuDefs.biblio,
    ...storageMenu,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <SherdEditTable />
      
      <LazySheet id="map">
        <RelatedContextMap currData={currData} />
      </LazySheet>
      <ScrollSheet id="table">
      </ScrollSheet>
      <LazySheet id="rel">
        <ViewRelationships
          currData={currData}
          parent={'bag'}
        />
      </LazySheet>
      <LazySheet id="images">
        <BagPhotos
          parent={'bag'}
        />
      </LazySheet>
      <LazySheet id="biblio">
        <Bibliography
          currData={currData}
          setCurrData={setCurrData}
          parent={'bag'}
        />
      </LazySheet>
      {storageMenu.length > 0 && (
        <LazySheet id="storage">
          <ItemStorage currData={currData} kind="bag" />
        </LazySheet>
      )}
      <LazySheet id="audit">
        <Audit
          parent={'bag'}
        />
      </LazySheet>
    </RightStack>
  );
};

export default RightBag;