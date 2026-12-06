import React, { useEffect, useMemo, useState } from 'react';
import Grid from '@mui/material/Grid';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableRow from '@mui/material/TableRow';

import { useStore } from '@/stores/store';
import { menuDefs } from 'components/layout/NavMenu';
import {
  InventoryFields,
  DescriptionFields,
} from 'components/input/excavation/MediaFields';
import {
  InputTextMulti,
  InputDate,
  SingleSelect,
  MultiSelect,
} from 'components/input/InputFields';
import { handleInputChange } from 'helpers/buttonActions';
import { LeftStack, DataEntry, DataSubEntry } from 'components/layout/Sheets';
import { makeRequest } from 'services/query';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import RasterUpload from 'components/input/excavation/RasterUpload';
import { metadataRows, withoutPipelineColumns } from 'helpers/rasterUpload';

/**
 * RasterFields — metadata for a single georeferenced raster
 * (DEM, orthophoto, hillshade, …) stored in prod.raster.
 *
 * Matches api.edit_raster (migration 008): media_type, raster_type,
 * parent_media (typically a photogrammetry session), recorded_at,
 * area, trench, contexts, description. The file itself (name, status,
 * metadata) is handled by RasterFile below.
 */
const RasterFields = ({ currData, setCurrData }) => {
  const terms    = useStore((s) => s.terms);
  const areas    = useStore((s) => s.areas);
  const trenches = useStore((s) => s.trenches);
  // Use ASUs (list_context_asu) rather than top-level contexts —
  // matches the Bag and Photogrammetry pickers. The DB column
  // `contexts uuid[]` has no FK so storing ASU uuids works.
  const ASUs     = useStore((s) => s.ASUs);

  // Photogrammetry sessions for the parent_media picker. Loaded
  // lazily — this list isn't preloaded into the global store and is
  // only relevant on the raster sheet.
  const [pgramOptions, setPgramOptions] = useState([]);
  useEffect(() => {
    let cancelled = false;
    makeRequest(
      'get',
      'list_photogrammetry?select=uuid,identifier,title&order=identifier',
      {},
      {},
    )
      .then((rows) => {
        if (!cancelled) setPgramOptions(rows || []);
      })
      .catch((err) => {
        console.error('Failed to load photogrammetry sessions:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Cascade: trenches narrow by selected area (list_trenches.area is
  // a uuid after migration 009), ASUs narrow by selected trench
  // (list_context_asu.trench has always been a uuid).
  const trenchOptions = (trenches || []).filter(
    (t) => !currData?.area || t.area === currData.area,
  );
  const asuOptions = (ASUs || []).filter(
    (a) => !currData?.trench || a.trench === currData.trench,
  );

  return (
    <DataSubEntry heading="Raster">
      <Grid size={{ xs: 12, sm: 6 }}>
        <SingleSelect
          name="media_type"
          label="Media type"
          currData={currData}
          setCurrData={setCurrData}
          options={terms?.media_type || []}
          optionLabel="label"
          optionValue="value"
          toolTip="General media category (typically 'Raster' or similar)."
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <SingleSelect
          name="raster_type"
          label="Raster type"
          currData={currData}
          setCurrData={setCurrData}
          options={terms?.raster_type || []}
          optionLabel="label"
          optionValue="value"
          toolTip="Specific raster product: DEM, orthophoto, hillshade, etc."
        />
      </Grid>

      <Grid size={{ xs: 12, md: 6 }}>
        <SingleSelect
          name="parent_media"
          label="Source"
          currData={currData}
          setCurrData={setCurrData}
          options={pgramOptions}
          optionLabel="identifier"
          optionValue="uuid"
          toolTip="The photogrammetry session this raster was derived from."
        />
      </Grid>
      <Grid size={{ xs: 12, md: 6 }}>
        <InputDate
          name="recorded_at"
          label="Recorded"
          currData={currData}
          setCurrData={setCurrData}
          toolTip="Date the source data was captured in the field."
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
          toolTip="Stratigraphic ASUs the raster covers."
        />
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

/**
 * RasterFile: the record's GeoTIFF. Upload or replace it, see where it is in
 * the pipeline, and read what the ingest worker found in it (#69). The file
 * name, status and metadata shown here are written by the upload and the
 * worker, never typed in.
 */
const RasterFile = ({ uuid, canEdit }) => {
  const [row, setRow] = useState(null);
  // A new record has no row to attach a file to until it has been saved.
  if (!uuid) return null;
  const details = metadataRows(row?.file_metadata);
  return (
    <DataSubEntry heading="File">
      <Grid size={{ xs: 12 }}>
        <RasterUpload uuid={uuid} canEdit={canEdit} onRow={setRow} />
      </Grid>
      {details.length > 0 && (
        <Grid size={{ xs: 12 }}>
          <Table size="small" aria-label="File details">
            <TableBody>
              {details.map(([label, value]) => (
                <TableRow key={label}>
                  <TableCell component="th" scope="row" sx={{ color: 'text.secondary', width: '40%' }}>{label}</TableCell>
                  <TableCell>{value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Grid>
      )}
    </DataSubEntry>
  );
};

const LeftRaster = ({ currData, setCurrData, NewComp }) => {
  const { canEdit } = useMenuAccess('media.raster');
  // Saved without the columns the upload and the worker own: this page's copy
  // of them goes stale as soon as an upload starts (helpers/rasterUpload.js).
  const savedData = useMemo(() => withoutPipelineColumns(currData), [currData]);
  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: savedData,
    viewTable: 'edit_raster',
    editTable: canEdit ? 'edit_raster' : undefined
  });

  const leftMenuItems = [
    menuDefs.mediainfo,
    menuDefs.gendesc,
  ];

  return (
    <LeftStack
      currData={currData}
      menuItems={leftMenuItems}
      NewComp={NewComp}
      loading
      readOnly={!canEdit}
    >
      <DataEntry id="mediainfo">
        <InventoryFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <RasterFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
        <RasterFile key={currData?.uuid} uuid={currData?.uuid} canEdit={canEdit} />
      </DataEntry>
      <DataEntry id="gendesc">
        <DescriptionFields currData={currData} setCurrData={canEdit ? setCurrData : undefined} />
      </DataEntry>
    </LeftStack>
  );
};

export default LeftRaster;
