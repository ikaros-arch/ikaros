import React, { useState, useEffect, useMemo } from 'react';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Modal from '@mui/material/Modal';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardActionArea from '@mui/material/CardActionArea';
import Typography from '@mui/material/Typography';
import SaveIcon from '@mui/icons-material/Save';
import CloseIcon from '@mui/icons-material/Close';
import { formatISO } from 'date-fns';

import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import {
  InventoryFields,
  MediaFields,
  FieldPhotoFields,
  FindPhotoFields,
} from 'components/input/excavation/MediaFields';
import FileUpload from 'components/input/excavation/FileUpload';
import { modalPanelClass } from 'helpers/modalStyle';

/**
 * Excavation-specific media upload modal.
 *
 * Replaces the generic NewMediaModal for the four photo subtypes
 * (field / find / bag / vessel). Renders the inventory + media metadata
 * fields, the subtype-specific extras, and the new excavation FileUpload
 * widget. On save it POSTs (or PATCHes when editing) to the matching
 * `edit_photo_<subtype>` view, automatically wiring the parent column for
 * the current page so the photo links to the right record.
 *
 * Props
 * -----
 * open, setOpen     : modal visibility.
 * subtype           : 'field' | 'find' | 'bag' | 'vessel'.
 * editTable         : PostgREST view to write to (e.g. edit_photo_vessel).
 * editData          : existing row when editing; null/undefined when adding.
 * setUpdate         : callback to trigger a refetch in the parent grid.
 * parentColumn      : the column on edit_photo_<subtype> that should hold
 *                     the current page's UUID. Set automatically by
 *                     MediaResource. May be null for field photos, where
 *                     the user picks parents in the form.
 * parentIsArray     : true if parentColumn is an `uuid[]` (field photos).
 */
const SUBTYPE_TITLE = {
  field:  'Field Photo',
  find:   'Find Photo',
  bag:    'Bag Photo',
  vessel: 'Vessel Photo',
};

const PhotoModalComponent = ({
  open,
  setOpen,
  subtype,
  editTable,
  editData,
  setUpdate,
  parentColumn,
  parentIsArray = false,
}) => {
  const [newData, setNewData] = useState({});
  const setSnackbarOpen = useStore((s) => s.setSnackbarOpen);
  const setSnackbarData = useStore((s) => s.setSnackbarData);
  const activeActor = useStore((s) => s.activeActor);
  const currentPageUuid = useStore((s) => s.currUuid);
  const terms = useStore((s) => s.terms);
  // The currently-loaded parent record on this page (Context / Trench /
  // Bag / Vessel / Find). Used to enrich the uploaded JPEG's EXIF/IPTC
  // headers with human-readable provenance.
  const currContext = useStore((s) => s.currContext);
  const currTrench  = useStore((s) => s.currTrench);
  const currASU     = useStore((s) => s.currASU);
  const currBag     = useStore((s) => s.currBag);
  const currVessel  = useStore((s) => s.currVessel);
  const currFind    = useStore((s) => s.currFind);

  const isEdit = Boolean(editData?.uuid);
  const title = useMemo(
    () => `${isEdit ? 'Edit ' : 'Add new '}${SUBTYPE_TITLE[subtype] || 'Photo'}`,
    [isEdit, subtype],
  );

  // Resolve the vocab.terms uuid for the media_type matching this subtype
  // (e.g. subtype='vessel' -> the term whose label is 'Vessel'). Used to
  // preset the Type dropdown when adding a new photo.
  const presetMediaTypeUuid = useMemo(() => {
    const list = terms?.media_type || [];
    const match = list.find(
      (t) => (t.label || '').toLowerCase() === (subtype || '').toLowerCase(),
    );
    return match?.value || null;
  }, [terms, subtype]);

  useEffect(() => {
    if (editData) {
      setNewData(editData);
    } else {
      // For new photos, preset the Type dropdown (subtype → media_type)
      // and prefill the Photographer with the currently logged-in actor.
      const seed = {};
      if (presetMediaTypeUuid) seed.media_type = presetMediaTypeUuid;
      if (activeActor?.uuid)   seed.photographer = activeActor.uuid;
      setNewData(seed);
    }
  }, [editData, open, presetMediaTypeUuid, activeActor]);

  const buildParentPatch = () => {
    if (!parentColumn || !currentPageUuid) return {};
    if (!parentIsArray) {
      return { [parentColumn]: currentPageUuid };
    }
    const existing = Array.isArray(newData[parentColumn]) ? newData[parentColumn] : [];
    if (existing.includes(currentPageUuid)) return {};
    return { [parentColumn]: [...existing, currentPageUuid] };
  };

  // Columns supported by each edit_photo_<subtype> view. Used to strip
  // fields the underlying table doesn't have (e.g. `camera` on photo_bag)
  // so PostgREST doesn't reject the insert/update with a 400.
  //
  // COMMON_COLUMNS are present on every edit_photo_<subtype> view (they
  // come from prod.media_parent + the standard audit/identity columns).
  // SUBTYPE_EXTRA_COLUMNS lists only the columns unique to each subtype.
  const COMMON_COLUMNS = [
    'uuid', 'identifier', 'title', 'filename', 'media_type', 'description',
    'phase', 'status', 'geom', 'created_at', 'updated_at', 'updated_by',
    'photographer', 'position', 'rotation',
  ];
  const SUBTYPE_EXTRA_COLUMNS = {
    field:  ['parent_context', 'parent_asu', 'parent_find', 'parent_trench'],
    find:   ['artefact', 'camera', 'crop', 'annotations'],
    bag:    ['bag', 'crop', 'annotations', 'recorded_at'],
    vessel: ['vessel', 'crop', 'annotations', 'recorded_at'],
  };
  const SUBTYPE_COLUMNS = Object.fromEntries(
    Object.entries(SUBTYPE_EXTRA_COLUMNS).map(([k, extras]) => [
      k, new Set([...COMMON_COLUMNS, ...extras]),
    ]),
  );

  const pickSubtypeColumns = (row) => {
    const allowed = SUBTYPE_COLUMNS[subtype];
    if (!allowed) return row;
    const out = {};
    Object.keys(row).forEach((k) => {
      if (allowed.has(k)) out[k] = row[k];
    });
    return out;
  };

  // Build the EXIF/IPTC enrichment payload that ships with the upload.
  // We pull the parent record's identifier (Context / Trench / Bag /
  // Vessel / Find) from the store and let the storage-api stamp it into
  // the JPEG so the file is meaningful when shared outside the database.
  const extraMetadata = useMemo(() => {
    const parentRecord = (
      subtype === 'find'   ? currFind   :
      subtype === 'bag'    ? currBag    :
      subtype === 'vessel' ? currVessel :
      subtype === 'field'  ? (currContext || currASU || currTrench) :
      null
    );
    const trenchLabel  = currTrench?.identifier || currTrench?.label || null;
    const contextLabel = currContext?.identifier || currContext?.label || null;
    const category =
      parentRecord?.category_label ||
      parentRecord?.artefact_category_label ||
      parentRecord?.bag_category_label ||
      null;
    return {
      identifier:        newData?.identifier || null,
      parent_identifier: parentRecord?.identifier || parentRecord?.label || null,
      trench:            trenchLabel,
      context:           contextLabel,
      category,
    };
  }, [subtype, newData?.identifier, currContext, currTrench, currASU, currBag, currVessel, currFind]);

  const savePhoto = async () => {
    try {
      const stamp = {
        updated_at: formatISO(new Date()),
        updated_by: activeActor?.uuid || null,
      };

      if (isEdit) {
        const updateData = pickSubtypeColumns({ ...newData, ...stamp });
        const updatedRow = await makeRequest(
          'PATCH',
          `${editTable}?uuid=eq.${newData.uuid}`,
          updateData,
          { Prefer: "return=representation" },
        );
        setSnackbarData({
          actionType: 'save',
          messageType: 'success',
          messageText: `Photo ${updatedRow[0].uuid} updated.`,
        });
      } else {
        const insertData = pickSubtypeColumns({
          ...newData,
          ...buildParentPatch(),
          ...stamp,
        });
        const insertedRow = await makeRequest(
          'POST',
          editTable,
          insertData,
          { Prefer: "return=representation" },
        );
        setSnackbarData({
          actionType: 'save',
          messageType: 'success',
          messageText: `Photo ${insertedRow?.[0]?.uuid || ''} saved.`,
        });
      }
      setUpdate(true);
    } catch (error) {
      console.error('Error saving photo', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText:
          'Save failed: ' +
          (error.message || '') +
          ' ' +
          (error.response?.data?.message || ''),
      });
    } finally {
      setSnackbarOpen(true);
      setNewData({});
      setOpen(false);
    }
  };

  const cancel = () => {
    setNewData({});
    setOpen(false);
  };

  return (
    <Modal open={open} onClose={() => setOpen(false)} aria-labelledby="excavation-photo-modal">
      <Box className={modalPanelClass()}>
        <Typography id="excavation-photo-modal" variant="h6" component="h2">
          {title}
        </Typography>
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mt: 1,
            mb: 2
          }}>
          Upload a photo (JPG, PNG, HEIC, HEIF, TIFF or WEBP). Non-JPEG inputs
          will be converted to JPEG on the server. EXIF capture time is read
          automatically when present.
        </Typography>

        <Grid container spacing={2}>
          <InventoryFields currData={newData} setCurrData={setNewData} />
          <MediaFields currData={newData} setCurrData={setNewData} subtype={subtype} />

          {subtype === 'field' && (
            <FieldPhotoFields currData={newData} setCurrData={setNewData} />
          )}
          {subtype === 'find' && (
            <FindPhotoFields currData={newData} setCurrData={setNewData} />
          )}
          {/* bag and vessel have no extra subtype-specific fields beyond the
              parent reference, which is set automatically on save. */}

          <Grid size={{ xs: 12 }}>
            <Typography variant="subtitle1" sx={{ mt: 2 }}>
              Upload file
            </Typography>
            <FileUpload
              currData={newData}
              setCurrData={setNewData}
              subtype={subtype}
              extraMetadata={extraMetadata}
            />
          </Grid>

          <Grid size={{ xs: 6 }}>
            <Card>
              <CardActionArea>
                <CardContent onClick={savePhoto}>
                  <SaveIcon />
                  <Typography gutterBottom variant="subtitle1" component="p">
                    Save
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
          <Grid size={{ xs: 6 }}>
            <Card>
              <CardActionArea>
                <CardContent onClick={cancel}>
                  <CloseIcon />
                  <Typography gutterBottom variant="subtitle1" component="p">
                    Cancel
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
        </Grid>
      </Box>
    </Modal>
  );
};

const PhotoModal = React.memo(PhotoModalComponent);

export default PhotoModal;
export { PhotoModal, SUBTYPE_TITLE };
