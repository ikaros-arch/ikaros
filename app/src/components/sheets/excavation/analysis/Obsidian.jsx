import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  ObjectDetailFields,
  DimensionsFields,
  RetouchFields,
  InterpretationFields
} from 'components/input/excavation/ObsidianFields';
import { RightStack, LazySheet, LeftStack, DataEntry } from "components/layout/Sheets";
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import { FindPhotos } from 'components/sheets/excavation/Media';
import Audit from 'components/sheets/excavation/Audit';
import { BibliographyFields } from '@/components/input/excavation/BibliographyFields';


export const LeftObsidian = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('analysis.obsidian');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_object_obsidian',
    editTable: canEdit ? 'edit_object_obsidian' : undefined
  });

  const leftMenuItems = [
    menuDefs.objectanalysis,
    menuDefs.physdesc,
    menuDefs.spesdesc,
    menuDefs.interpretation,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="objectanalysis" rolling >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <ObjectDetailFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="physdesc" rolling >
        <DimensionsFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="spesdesc" rolling >
        <RetouchFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="interpretation" >
        <InterpretationFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export const RightObsidian = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('analysis.obsidian');
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.images,
    menuDefs.biblio,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <RelatedContextMap currData={currData} />
      <LazySheet id="images">
        <FindPhotos
          parent={'artefact'}
        />
      </LazySheet>
      <LazySheet id="biblio">
        <BibliographyFields
          currData={currData}
          setCurrData={canEdit ? setCurrData : undefined}
          parent={'object'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'obsidian'}
        />
      </LazySheet>
    </RightStack>
  );
};
