import React from 'react';
import Grid from '@mui/material/Grid';
import { FormGroup } from '@mui/material';

import { useStore } from '@/stores/store';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
} from 'components/input/excavation/MediaFields';
import {
  InputText,
  InputTextMulti,
  SingleSelect,
  MultiSelect,
  InputDate,
  CheckInput,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { RightStack, LazySheet, LeftStack, DataEntry, DataSubEntry } from 'components/layout/Sheets';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';

import MediaMap from 'components/sheets/excavation/map/MediaMap';
import { Images } from 'components/sheets/mima/MimaResources';
import { Threed } from 'components/sheets/mima/Mima3d';
import { Rasters } from 'components/sheets/excavation/media/Rasters';
import Audit from 'components/sheets/excavation/Audit';
import TopoPointEditTable from 'components/sheets/excavation/media/TopoPointEditTable';

// Equipment types we offer in the device dropdown. The list_equipment
// view (extended in migration 007) returns `equipment_type_label` for
// each row, which is matched against this set so the picker only shows
// devices relevant to a photogrammetry session.
const PHOTOGRAMMETRY_DEVICE_TYPES = new Set(['field recording', 'photography']);

/**
 * PhotogrammetrySessionFields — the metadata replacing the legacy
 * "Photogrammetry register" Excel sheet. Edits a row of
 * api.edit_photogrammetry: identifier, recorded_at, area, trench, context,
 * photographer, device, three progress flags, an optional PSX path, and a
 * notes field.
 */
const PhotogrammetrySessionFields = ({ currData, setCurrData }) => {
  const actors    = useStore((s) => s.actors);
  const areas     = useStore((s) => s.areas);
  const trenches  = useStore((s) => s.trenches);
  // Use ASUs (list_context_asu) rather than top-level contexts —
  // matches the Bag module and reflects field practice that
  // photogrammetry is shot per arbitrary sub-unit. The DB column is
  // still `context uuid` (no FK), so storing an ASU uuid is fine.
  const ASUs      = useStore((s) => s.ASUs);
  const equipment = useStore((s) => s.equipment);

  // Filter the device dropdown to equipment with a relevant type. Falls
  // back to the full list when the type column isn't populated yet (older
  // equipment records won't have it set).
  const deviceOptions = (equipment || []).filter((e) => {
    const t = (e?.equipment_type_label || '').toLowerCase();
    return !t || PHOTOGRAMMETRY_DEVICE_TYPES.has(t);
  });

  // Cascade: trenches narrow by selected area (list_trenches.area is
  // a uuid after migration 009), ASUs narrow by selected trench
  // (list_context_asu.trench has always been a uuid).
  const trenchOptions = (trenches || []).filter(
    (t) => !currData?.area || t.area === currData.area,
  );
  const asuOptions = (ASUs || []).filter(
    (a) => !currData?.trench || a.trench === currData.trench,
  );

  const flagFields = [
    { field: 'is_complete',     label: 'Processing complete',
      tip: 'Metashape processing completed.' },
    { field: 'is_cropped',      label: 'Model cropped',
      tip: 'The processed model has been cleaned up / cropped.' },
    { field: 'is_gis_uploaded', label: 'Uploaded to GIS',
      tip: 'The orthophoto / DEM has been imported into the 3D GIS.' },
  ];

  return (
    <DataSubEntry heading="Photogrammetry session">
      <Grid size={{ xs: 12, md: 6 }}>
        <InputDate
          name="recorded_at"
          label="Date"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="Date the photogrammetry capture was carried out."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <SingleSelect
          name="photographer"
          label="Recorded by"
          currData={currData}
          setCurrData={setCurrData}
          options={actors}
          optionLabel="name"
          optionValue="uuid"
          toolTip="Person who carried out the capture."
        />
      </Grid>

      <Grid size={{ xs: 12, sm: 4 }}>
        <SingleSelect
          name="area"
          label="Area"
          currData={currData}
          setCurrData={setCurrData}
          options={areas}
          optionLabel="identifier"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 4 }}>
        <SingleSelect
          name="trench"
          label="Trench"
          currData={currData}
          setCurrData={setCurrData}
          options={trenchOptions}
          optionLabel="identifier"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 4 }}>
        <MultiSelect
          name="contexts"
          label="Contexts/ASUs"
          currData={currData}
          setCurrData={setCurrData}
          options={asuOptions}
          optionLabel="label"
          optionValue="value"
          toolTip="One or more ASUs covered by this photogrammetry session."
        />
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <SingleSelect
          name="device"
          label="Device"
          currData={currData}
          setCurrData={setCurrData}
          options={deviceOptions}
          optionLabel="label"
          optionValue="value"
          toolTip="Camera, RTK rover or other field recording device used."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <InputText
          name="psx_file"
          label="PSX file"
          value={currData?.psx_file}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip="Path or filename of the Agisoft Metashape (.psx) project."
        />
      </Grid>

      <Grid size={{ xs: 12 }}>
        <FormGroup row>
          {flagFields.map(({ field, label, tip }) => (
            <CheckInput
              key={field}
              name={field}
              label={label}
              currData={currData}
              setCurrData={setCurrData}
              toolTip={tip}
            />
          ))}
        </FormGroup>
      </Grid>

      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="description"
          label="Notes"
          value={currData?.description}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={3}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const LeftPhotogrammetry = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('media.photogrammetry');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photogrammetry',
    editTable: canEdit ? 'edit_photogrammetry' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.photodetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <PhotogrammetrySessionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="photodetails" >
      </DataEntry>
    </LeftStack>
  );
};

export const LeftFindPhotogrammetry = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('media.findphotogrammetry');
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: 'edit_photogrammetry',
    editTable: canEdit ? 'edit_photogrammetry' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.photodetails,
  ];

  return (
    <LeftStack currData={currData} menuItems={leftMenuItems} NewComp={NewComp} loading readOnly={!canEdit} >
      <DataEntry id="mediainfo" >
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
      <DataEntry id="photodetails" >
      </DataEntry>
    </LeftStack>
  );
};

export const RightPhotogrammetry = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('media.photogrammetry');

  // The right pane shows the resulting media: orthophotos / DEMs in
  // the dedicated Rasters list, the 3D model in Threed, plus general
  // images. All wired through parent='photogrammetry' / parent_media.
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.targets,
    menuDefs.rasters,
    menuDefs.images,
    menuDefs.threed,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <LazySheet id="map">
        <MediaMap
          currData={currData}
          parent={'photogrammetry'}
        />
      </LazySheet>
      <TopoPointEditTable currData={currData} />
      <LazySheet id="rasters">
        <Rasters canEdit={canEdit} />
      </LazySheet>
      <LazySheet id="images">
        <Images
          parent={'photogrammetry'}
        />
      </LazySheet>
      <LazySheet id="threed">
        <Threed
          parent={'photogrammetry'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'photogrammetry'}
        />
      </LazySheet>
    </RightStack>
  );
};