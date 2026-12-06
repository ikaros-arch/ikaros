import React, { useEffect, useState, useRef, useMemo, lazy } from 'react';
import { useNavigate } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardActions from '@mui/material/CardActions';
import CardActionArea from '@mui/material/CardActionArea';
import CardMedia from '@mui/material/CardMedia';
import Typography from '@mui/material/Typography';
import { formatISO } from 'date-fns';
import Collapse from '@mui/material/Collapse';
import Link from '@mui/material/Link';
import IconButton from '@mui/material/IconButton';
import Edit from '@mui/icons-material/Edit';
import Delete from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import LaunchIcon from '@mui/icons-material/Launch';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import DragIndicator from '@mui/icons-material/DragIndicator';
import Rotate90DegreesCwIcon from '@mui/icons-material/Rotate90DegreesCw';
import { LinearLoading } from '@/components/layout/Loading';
import { useStore } from '@/stores/store';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { pendingUploadSrc } from '@/offline/uploadQueue';
import { makeRequest } from 'services/query';
import { iiifBase, iiifInfoUrl, iiifImageUrl } from 'helpers/iiif';
import { isOffline } from '@/offline/connectivity';
import { ScrollSheet } from 'components/layout/Sheets';
import ConfirmationDialog from '@/components/modals/ConfirmationDialog';
import LazyIframePreview from '@/components/visualisations/mima/LazyIframePreview';
// AnnotationImage pulls in OpenSeadragon (~250 kB). Lazy-load it so the
// initial bundle stays small and we only pay the cost on photo sheets.
const AnnotationImage = lazy(() => import('@/components/visualisations/excavation/AnnotationImage'));
import { debounce } from 'lodash';

const NewMediaModal = lazy(() => import('components/Modals').then(module => ({ default: module.NewMediaModal })));
const PhotoModal = lazy(() => import('components/sheets/excavation/media/PhotoModal'));

// Subtypes that route through the new excavation PhotoModal + JPEG-converting upload pipeline.
const PHOTO_SUBTYPES = new Set(['field', 'find', 'bag', 'vessel']);
const isPhotoSubtype = (s) => PHOTO_SUBTYPES.has(s);

/**
 * A media record's page. Photo subtypes have their own route; without it,
 * `/Media/<uuid>` landed on the Media overview, the uuid dropped (2026-10-11).
 */
const mediaRecordPath = (subtype, uuid) => (isPhotoSubtype(subtype) ? `/Media/${subtype}/${uuid}` : `/Media/${uuid}`);

/**
 * PhotoViewer — thin wrapper around the lazy `AnnotationImage` viewer
 * that owns the local annotation/rotation buffer and the debounced PATCH
 * back to the row. Used both inside `SingleResource` (always mounted) and
 * inside `ResourceCard` (only mounted on the expanded card), so the
 * heavy OpenSeadragon / Annotorious bundle is paid for on demand.
 *
 * Props
 * -----
 * item      : the photo row (must have `uuid`, `filename`, optional
 *             `annotations`, `rotation`).
 * editTable : PostgREST table to PATCH (e.g. `edit_photo_field`).
 * subtype   : IIIF subtype path segment (`field` / `find` / `bag` / `vessel`).
 * height    : viewer height in px.
 */
const PhotoViewer = ({ item, editTable, subtype, height = 500 }) => {
  const domain = useStore((state) => state.env.domainName);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const activeActor = useStore((state) => state.activeActor);
  const tagOptions = useStore((state) => state.terms?.photo_annotation_tag) || null;

  const [annotations, setAnnotations] = useState(item?.annotations || []);

  // Refresh local annotation buffer when the parent swaps to a different
  // row (e.g. user expands a different card, or fetchMedia repopulates).
  useEffect(() => {
    setAnnotations(item?.annotations || []);
  }, [item?.uuid, item?.annotations]);

  const infoUrl = item?.filename
    ? iiifInfoUrl(domain, subtype, item.filename)
    : null;
  const imageUrl = item?.filename
    ? iiifImageUrl(domain, subtype, item.filename, { rotation: item.rotation })
    : null;

  const persistAnnotations = useMemo(() => debounce(async (uuid, anns) => {
    if (!editTable || !uuid) return;
    try {
      await makeRequest('PATCH', `${editTable}?uuid=eq.${uuid}`, { annotations: anns });
    } catch (error) {
      console.error('Failed to save annotations:', error);
      setSnackbarData({
        actionType: 'update',
        messageType: 'error',
        messageText: `Failed to save annotations: ${error.message}`,
      });
      setSnackbarOpen(true);
    }
  }, 600), [editTable, setSnackbarData, setSnackbarOpen]);

  useEffect(() => () => persistAnnotations.cancel(), [persistAnnotations]);

  // Deep-zoom/annotation editing needs a live info.json + tile fetch, which
  // can never succeed offline (photo thumbnails aren't cached yet — see
  // helpers/iiif.js). Fall back to the plain full-size image instead of a
  // viewer stuck loading forever; annotation editing isn't offered offline.
  // ...and a photo saved offline and not uploaded yet has no tiles anywhere
  // (Phase I.2 WP8): the plain image, from the device.
  if (isOffline() || pendingUploadSrc(subtype, item?.filename)) {
    return (
      <CardMedia component="img" image={imageUrl} alt="Image preview (offline — deep zoom unavailable)" sx={{ objectFit: 'contain', height }} />
    );
  }

  return (
    <AnnotationImage
      src={infoUrl}
      rotation={item?.rotation || 0}
      height={height}
      annotations={annotations}
      creator={activeActor ? { id: activeActor.uuid, name: activeActor.name || activeActor.initials } : null}
      tagOptions={tagOptions}
      onChange={(newAnnotations) => {
        setAnnotations(newAnnotations);
        persistAnnotations(item.uuid, newAnnotations);
      }}
    />
  );
};

export const ResourceCard = ({
  item,
  index,
  navigate,
  type,
  subtype='',
  editTable,
  single,
  setEditData,
  setUpdate,
  dragId,
  onDragStart,
  onDragOver,
  onDragEnd
}) => {
  const domain = useStore(state => state.env.domainName);
  const [expanded, setExpanded] = useState(single);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const [openDialog, setOpenDialog] = useState(false);
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (item) {
      if (item.link) {
        setUrl(`https://${domain}/resources/redirect?url=${encodeURIComponent(item.url)}`);
      } else {
        setUrl(iiifBase(domain, subtype));
      }
    }
  }, [item]);

  const handleEdit = () => {
    setEditData(item);
  };

  const handleDelete = async () => {
    try {
      const deletedRow = await makeRequest('DELETE', `${editTable}?uuid=eq.${item.uuid}`,'{}', { Prefer: "return=representation" });
      console.log("Row deleted: ", deletedRow[0].uuid)
      setSnackbarData ({
        "actionType": "delete",
        "messageType": "success",
        "messageText": `Resource ${deletedRow[0].uuid} (${type}) deleted.`
      });
      setSnackbarOpen(true);
      setUpdate(true);
      setOpenDialog(false);
    } catch (error) {
      console.log('Error deleting data: ', error);
      setSnackbarData ({
        "actionType": "delete",
        "messageType": "error",
        "messageText": `Delete failed: \n\n${error.message} \n ${error.response?.data.message}`
      });
    };
  };

  const handleRotate = async () => {
    try {
      const rotatedRow = await makeRequest('PATCH', `${editTable}?uuid=eq.${item.uuid}`, {rotation: (item.rotation + 90) % 360}, { Prefer: "return=representation" });
      console.log("Row rotated: ", rotatedRow[0].uuid)
      setSnackbarData ({
        "actionType": "update",
        "messageType": "success",
        "messageText": `Resource ${rotatedRow[0].uuid} (${type}) rotated.`
      });
      setSnackbarOpen(true);
      setUpdate(true);
      setOpenDialog(false);
    } catch (error) {
      console.log('Error rotating data: ', error);
      setSnackbarData ({
        "actionType": "update",
        "messageType": "error",
        "messageText": `Rotate failed: \n\n${error.message} \n ${error.response?.data.message}`
      });
    };
  };

  const handleExpandClick = () => {
    setExpanded(!expanded); // Toggle expanded state
  };

  return (
    <Grid
      size={{ xs: 12, sm: expanded ? 12 : 6, md: expanded ? 12 : 4 }}
      draggable
      onDragStart={(e) => onDragStart && onDragStart(e, item.uuid)}
      onDragOver={(e) => onDragOver && onDragOver(e, item.uuid)}
      onDragEnd={(e) => onDragEnd && onDragEnd(e)}
      sx={{ opacity: dragId === item.uuid ? 0.4 : 1 }}
    >
      <Card
        variant="outlined"
        sx={{
          marginBottom: 2,
          width: '100%',
          gridRowEnd: expanded ? 'span 2' : undefined,
          borderStyle: dragId === item.uuid ? 'dashed' : 'solid'
        }}
      >
        <CardContent sx={{ pb: 1, pt: 1 }}>
          <Typography variant="body2" sx={{ mt: 1 }}>
            <Link
              href={item.link
                ? item.url
                : iiifImageUrl(domain, subtype, item.filename, { rotation: item.rotation })}
              target="_blank"
              rel="noopener noreferrer"
            >
              {item.title ? item.title : item.filename ? item.filename : item.url ? item.url : item.uuid}
            </Link>
          </Typography>
        </CardContent>
        {type === 'images' && (
          expanded && isPhotoSubtype(subtype) ? (
            // The deep-zoom + annotation viewer is heavy (~250 kB OSD
            // bundle, lazily loaded). Only mount it when the card is
            // actually expanded so collapsed cards stay cheap.
            (<PhotoViewer
              item={item}
              editTable={editTable}
              subtype={subtype}
              height={500}
            />)
          ) : (
            <CardMedia
              component="img"
              image={iiifImageUrl(domain, subtype, item.filename, {
                size: expanded ? '600,' : ',180',
                rotation: item.rotation,
              })}
              alt="Image preview"
              sx={{ objectFit: 'cover' }}
            />
          )
        )}
        {type === 'documents' && (
          <LazyIframePreview
            type={type}
            expanded={expanded}
            single={single}
            src={url}
            iframeAlt={`PDF Preview - ${item.filename || index}`}
          />
        )}
        {type === 'links' && (
          <LazyIframePreview
            type={type}
            expanded={expanded}
            single={single}
            src={item.url}
            iframeAlt={`Web Preview - ${index}`}
          />
        )}
        {type === 'threed' && (
          <CardMedia
            component="iframe"
            src={item.url
              ? item.url
              : item.filename
                ? `https://${domain}/resources/3dviewer?model=${encodeURIComponent(item.filename)}`
                : `https://${domain}/resources/3dviewer?model=${encodeURIComponent(item.uuid)}`}
            width="100%"
            height={expanded ? "500" : "auto"}
            frameBorder="0"
            alt={`3dhop - ${index}`}
          />
        )}
        <CardActions sx={{ pt: 0 }}>
          <IconButton
            size="small"
            aria-label="drag"
            sx={{ cursor: 'grab' }}
            onMouseDown={(e) => e.stopPropagation()}
            draggable
            onDragStart={(e) => onDragStart && onDragStart(e, item.uuid)}
            onDragOver={(e) => onDragOver && onDragOver(e, item.uuid)}
            onDragEnd={(e) => onDragEnd && onDragEnd(e)}
          >
            <DragIndicator fontSize="small" />
          </IconButton>
          <IconButton
            onClick={handleExpandClick}
            aria-expanded={expanded}
            size="small"
            aria-label="show more"
          >
            {expanded ? <ExpandLess /> : <ExpandMore /> }
          </IconButton>
          <IconButton aria-label="edit" size="small" onClick={() => handleEdit()}>
            <Edit />
          </IconButton>
          <IconButton aria-label="delete" size="small" onClick={() => setOpenDialog(true)}>
            <Delete />
          </IconButton>
          <IconButton aria-label="rotate" size="small" onClick={() => handleRotate()}>
            <Rotate90DegreesCwIcon />
          </IconButton>
          <IconButton
            aria-label="Open" size="small" onClick={() => navigate(mediaRecordPath(subtype, item.uuid))}>
            <LaunchIcon />
          </IconButton>
        </CardActions>
        <Collapse in={expanded} timeout="auto" unmountOnExit>
          {item.description &&
            <Typography variant="body1" sx={{ padding: 1 }}>
                <Typography component="span" sx={{
                  fontStyle: "italic"
                }}>Description:</Typography> {item.description}
            </Typography>
          }

          {/* Potentially other content types could be handled here */}
        </Collapse>
      </Card>
      <ConfirmationDialog
        open={openDialog}
        onClose={() => setOpenDialog(false)}
        onConfirm={() => handleDelete()}
        title={`Delete ${type}`}
        description={`This will delete the ${type} resource ${item.filename ? item.filename : item.uuid}. Are you sure?`}
        confirmButtonText={`Delete`}
        confirmButtonColor={`error`}
      />
    </Grid>
  );
};

const ViewResourceCard = ({ item, index, navigate, type, subtype = '', single }) => {
  const domain = useStore(state => state.env.domainName);
  const [url, setUrl] = useState(null);
  const [expanded, setExpanded] = useState(single);

  const handleExpandClick = () => {
    setExpanded(!expanded); // Toggle expanded state
  };

    useEffect(() => {
      if (item) {
        if (item.link) {
          setUrl(`https://${domain}/resources/redirect?url=${encodeURIComponent(item.url)}`);
        } else {
          setUrl(`https://${domain}/resources/${encodeURIComponent(item.url)}`);
        }
      }
    }, [item]);

  // Photos are addressed by `filename` through IIIF, not by `url` like documents and
  // links — computed per render so an offline cached thumbnail is picked up immediately.
  const imageUrl = item?.filename
    ? iiifImageUrl(domain, subtype, item.filename, { size: expanded ? '600,' : ',180', rotation: item.rotation })
    : url;

  return (
    <Grid size={{ xs: 12, sm: expanded ? 12 : 6, md: expanded ? 12 : 4 }}>
      <Card
        variant="outlined"
        sx={{
          marginBottom: 2,
          width: '100%',
          gridRowEnd: expanded ? 'span 2' : undefined,
        }}
      >
        <CardContent>
          <Typography variant="body2" sx={{ marginTop: 2 }}>
            <Link href={item.link ? item.url : url} target="_blank" rel="noopener noreferrer">
              {item.title ? item.title : item.filename ? item.filename : item.url ? item.url : item.uuid}
            </Link>
          </Typography>
          {item.description &&
            <Typography variant="body1" sx={{ padding: 1 }}>
                <Typography component="span" sx={{
                  fontStyle: "italic"
                }}>Description:</Typography> {item.description}
            </Typography>
          }
        </CardContent>
        {type === 'images' && !item?.link && (
          <CardMedia
            component="img"
            image={imageUrl}
            alt="Image preview"
            sx={{ objectFit: 'cover' }}
          />
        )}
        {type === 'documents' && !item?.link && (
          <LazyIframePreview
            type={type}
            expanded={expanded}
            single={single}
            src={url}
            iframeAlt={`PDF Preview - ${item.filename || index}`}
          />
        )}
        {type === 'links' && (
          <LazyIframePreview
            type={type}
            expanded={expanded}
            single={single}
            src={item.url}
            iframeAlt={`Web Preview - ${index}`}
          />
        )}
        {type === 'threed' && (
          <CardMedia
            component="iframe"
            src={item.url
              ? item.url
              : item.filename
                ? `https://${domain}/resources/3dviewer?model=${encodeURIComponent(item.filename)}`
                : `https://${domain}/resources/3dviewer?model=${encodeURIComponent(item.uuid)}`}
            width="100%"
            height={expanded ? "500" : "auto"}
            frameBorder="0"
            alt={`3dhop - ${index}`}
          />
        )}
        <CardActions>
          {(type === 'threed' || (type === 'documents' && !item?.link) || type === 'links') && (
            <IconButton
              onClick={handleExpandClick}
              aria-expanded={expanded}
              size="small"
              aria-label="show more"
            >
              {expanded ? <ExpandLess /> : <ExpandMore /> }
            </IconButton>
          )}
          <IconButton
            aria-label="Open" size="small" onClick={() => navigate(mediaRecordPath(subtype, item.uuid))}>
            <LaunchIcon />
          </IconButton>
        </CardActions>
      </Card>
    </Grid>
  );
};

export const MediaResource = ({ type, subtype, query, editTable='edit_media', title, modalType, parentColumn, parentIsArray = false }) => {
  const uuid = useStore((state) => state.currUuid);
  const editMode = useStore(state => state.editMode);
  // Offline, editing is locked but adding a photo is allowed (Phase I.2 WP8):
  // a new photo is a create, even on a record that is itself read-only.
  const { canCreate } = useMenuAccess('media');
  const canAdd = isPhotoSubtype(subtype) && canCreate;
  const [open, setOpen] = useState(false);
  const [editData, setEditData] = useState(null);
  const [update, setUpdate] = useState(false);
  const [media, setMedia] = useState([]);
  const [loading, setLoading] = useState(false);
  const [dragId, setDragId] = useState(null);
  const navigate = useNavigate();
  const userRole = useStore(state => state.userRole);
  const activeActor = useStore(state => state.activeActor);

  const fetchMedia = async () => {
    if (!uuid) return;
    setLoading(true);
    try {
      const data = await makeRequest(
        'get',
        query,
        {},
        {}
      );
      // Defensive dedupe: the view should already be 1-row-per-photo,
      // but two effects used to race-fire fetchMedia on mount and the
      // resulting setMedia calls could leave duplicate cards in some
      // re-render orders. Keep the last occurrence of each uuid.
      const byUuid = new Map();
      data.forEach((d) => { if (d?.uuid) byUuid.set(d.uuid, d); });
      const deduped = Array.from(byUuid.values());
      // Ensure each item has a position (fallback: index)
      const withPos = deduped.map((d, i) => ({
        ...d,
        position: Number.isInteger(d.position) ? d.position : i
      }));
      // Normalize (compact) positions
      withPos.sort((a, b) => a.position - b.position)
             .forEach((d, i) => { d.position = i; });
      setMedia(withPos);
    } catch (error) {
      console.error(`Error fetching ${type} media:`, error);
    } finally {
      setLoading(false);
    }
  };

  // Single source of truth for refetch: re-fetch when the parent record
  // changes (uuid) or when a child component (PhotoModal, ResourceCard)
  // flips `update` to signal a write. `update` is initialised to false
  // so the [uuid] effect alone covers initial mount — previously both
  // effects fired in parallel on mount and could leave duplicate cards
  // in the DOM when the responses interleaved with a re-render.
  useEffect(() => {
    if (update) {
      fetchMedia();
      setUpdate(false);
    }
  }, [update]);

  useEffect(() => {
    fetchMedia();
  }, [uuid]);

  useEffect(() => {
    if (editData) {
      setOpen(true);
    }
  }, [editData]);

  useEffect(() => {
    if (!open) {
      setEditData(null);
    }
  }, [open]);

  const persistOrder = async (items) => {
    try {
      await Promise.all(
        items.map((m, i) => {
          const updateData = {
            position: i,
            updated_at: formatISO(new Date()),
            updated_by: activeActor?.uuid || null
          };
          return makeRequest(
            'PATCH',
            `${editTable}?uuid=eq.${m.uuid}`,
            updateData,
            "Prefer: resolution=merge-duplicates"
          )
        })
      );
    } catch (e) {
      console.error('Order save failed', e);
    }
  };

  const onDragStart = (e, id) => {
    setDragId(id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const onDragOver = (e, overId) => {
    e.preventDefault();
    if (!dragId || dragId === overId) return;
    const currentIdx = media.findIndex(m => m.uuid === dragId);
    const overIdx = media.findIndex(m => m.uuid === overId);
    if (currentIdx === -1 || overIdx === -1) return;
    const reordered = [...media];
    const [moved] = reordered.splice(currentIdx, 1);
    reordered.splice(overIdx, 0, moved);
    reordered.forEach((m, i) => { m.position = i; });
    setMedia(reordered);
  };

  const onDragEnd = () => {
    if (media.length) persistOrder(media);
    setDragId(null);
  };

  if (!uuid || loading) {
    return (
      <ScrollSheet id={type}>
        <LinearLoading />
      </ScrollSheet>
    );
  }

  if (!editMode && !canAdd && media.length === 0) {
    return null;
  }
  if (!editMode) {
    return (
    <ScrollSheet id={type} heading={title} scrollable>
      <Grid container spacing={2}>
        {media?.map((item, index) => (
          <ViewResourceCard
            item={item}
            navigate={navigate}
            index={index}
            key={index}
            type={type}
            subtype={subtype}
            single={media.length === 1}
          />
        ))}
        {canAdd && (
          <Grid size={{ xs: 12 }}>
            <Card>
              <CardActionArea>
                <CardContent onClick={() => { setEditData(null); setOpen(true); }}>
                  <AddIcon />
                  <Typography gutterBottom variant="subtitle1" component="p">
                    Add New {title}
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
        )}
      </Grid>
      {open && canAdd && (
        <PhotoModal
          open={open}
          setOpen={setOpen}
          subtype={subtype}
          editTable={editTable}
          editData={null}
          setUpdate={setUpdate}
          parentColumn={parentColumn}
          parentIsArray={parentIsArray}
        />
      )}
    </ScrollSheet>
    );
  }

  return (
    <ScrollSheet id={type} heading={title} scrollable>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12 }}>
          <Grid container spacing={2}>
            {media?.map((item, index) => (
              <ResourceCard
                item={item}
                navigate={navigate}
                index={index}
                key={item.uuid}
                type={type}
                subtype={subtype}
                editTable={editTable}
                single={media.length === 1}
                setEditData={setEditData}
                setUpdate={setUpdate}
                dragId={dragId}
                onDragStart={onDragStart}
                onDragOver={onDragOver}
                onDragEnd={onDragEnd}
              />
            ))}
          </Grid>
        </Grid>
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardActionArea>
              <CardContent
                onClick={() => {
                  setOpen(true);
                }}
              >
                <AddIcon />
                <Typography gutterBottom variant="subtitle1" component="p">
                  Add New {title}
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
      </Grid>
      {open && (
        isPhotoSubtype(subtype) ? (
          <PhotoModal
            open={open}
            setOpen={setOpen}
            subtype={subtype}
            editTable={editTable}
            editData={editData}
            setUpdate={setUpdate}
            parentColumn={parentColumn}
            parentIsArray={parentIsArray}
          />
        ) : (
          <NewMediaModal
            open={open}
            setOpen={setOpen}
            type={modalType}
            subtype={subtype}
            editData={editData}
            editTable={editTable}
            setUpdate={setUpdate}
          />
        )
      )}
    </ScrollSheet>
  );
};

export const SingleResource = ({
  currData,
  setCurrData,
  type,
  subtype='',
  editTable,
}) => {
  const domain = useStore(state => state.env.domainName);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  // Controlled vocabulary used to drive the annotation tag dropdown.
  // We look for a `photo_annotation_tag` term list first; if your project
  // doesn't define one yet the dropdown stays hidden and only the
  // free-text label is shown. Swap in any other `terms?.<type>` here to
  // change the picklist.
  const tagOptions = useStore(state => state.terms?.photo_annotation_tag) || null;
  const [openDialog, setOpenDialog] = useState(false);
  // `infoUrl` feeds the OpenSeadragon/Annotorious viewer (it consumes
  // info.json as a IIIF tile source); `imageUrl` is the rendered full image
  // for the "open in new tab" link.
  const [infoUrl, setInfoUrl] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);

  useEffect(() => {
    if (currData?.filename) {
      setInfoUrl(iiifInfoUrl(domain, subtype, currData.filename));
      setImageUrl(iiifImageUrl(domain, subtype, currData.filename, { rotation: currData.rotation }));
    }
  }, [currData, domain, subtype]);

  // Debounced PATCH for annotation changes. The annotator can fire many
  // events while a user is dragging vertices; we coalesce them into a
  // single round-trip ~600 ms after the last change.
  const persistAnnotations = useMemo(() => debounce(async (uuid, annotations) => {
    if (!editTable || !uuid) return;
    try {
      await makeRequest(
        'PATCH',
        `${editTable}?uuid=eq.${uuid}`,
        { annotations },
      );
    } catch (error) {
      console.error('Failed to save annotations:', error);
      setSnackbarData({
        actionType: 'update',
        messageType: 'error',
        messageText: `Failed to save annotations: ${error.message}`,
      });
      setSnackbarOpen(true);
    }
  }, 600), [editTable, setSnackbarData, setSnackbarOpen]);

  // Cancel any pending save when the resource changes / unmounts.
  useEffect(() => () => persistAnnotations.cancel(), [persistAnnotations]);

  const handleDelete = async () => {
    try {
      const deletedRow = await makeRequest('DELETE', `${editTable}?uuid=eq.${currData.uuid}`,'{}', { Prefer: "return=representation" });
      console.log("Row deleted: ", deletedRow[0].uuid)
      setSnackbarData ({
        "actionType": "delete",
        "messageType": "success",
        "messageText": `Resource ${deletedRow[0].uuid} (${type}) deleted.`
      });
      setSnackbarOpen(true);
      setUpdate(true);
      setOpenDialog(false);
    } catch (error) {
      console.log('Error deleting data: ', error);
      setSnackbarData ({
        "actionType": "delete",
        "messageType": "error",
        "messageText": `Delete failed: \n\n${error.message} \n ${error.response?.data.message}`
      });
    };
  };

  const handleRotate = async () => {
    const newRotation = ((currData.rotation || 0) + 90) % 360;
    // Optimistic local update so the viewer rotates immediately.
    setCurrData({ ...currData, rotation: newRotation });
    try {
      await makeRequest(
        'PATCH',
        `${editTable}?uuid=eq.${currData.uuid}`,
        { rotation: newRotation },
      );
    } catch (error) {
      console.error('Error rotating data:', error);
      setSnackbarData({
        actionType: 'update',
        messageType: 'error',
        messageText: `Rotate failed: \n\n${error.message} \n ${error.response?.data.message}`,
      });
      setSnackbarOpen(true);
    }
  };

  if (!currData) {
    return (
      <ScrollSheet id={type}>
        <LinearLoading />
      </ScrollSheet>
    );
  }

  return (
    <ScrollSheet id={type}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12 }}>
          <Card
            variant="outlined"
            sx={{
              marginBottom: 2,
              width: '100%',
            }}
          >
            <CardContent sx={{ pb: 1, pt: 1 }}>
              <Typography variant="body2" sx={{ mt: 1 }}>
                <Link href={currData.link ? currData.url : imageUrl} target="_blank" rel="noopener noreferrer">
                  {currData.title ? currData.title : currData.filename ? currData.filename : currData.uuid}
                </Link>
              </Typography>
            </CardContent>
            {isOffline() ? (
              <CardMedia component="img" image={imageUrl} alt="Image preview (offline — deep zoom unavailable)" sx={{ objectFit: 'contain', height: 500 }} />
            ) : (
              <AnnotationImage
                src={infoUrl}
                rotation={currData.rotation || 0}
                height={500}
                annotations={currData.annotations}
                creator={activeActor ? { id: activeActor.uuid, name: activeActor.name || activeActor.initials } : null}
                tagOptions={tagOptions}
                onChange={(newAnnotations) => {
                  setCurrData({ ...currData, annotations: newAnnotations });
                  persistAnnotations(currData.uuid, newAnnotations);
                }}
              />
            )}
            <CardActions sx={{ pt: 0 }}>
              <IconButton aria-label="delete" size="small" onClick={() => setOpenDialog(true)}>
                <Delete />
              </IconButton>
              <IconButton aria-label="rotate" size="small" onClick={() => handleRotate()}>
                <Rotate90DegreesCwIcon />
              </IconButton>
            </CardActions>
          </Card>
          <ConfirmationDialog
            open={openDialog}
            onClose={() => setOpenDialog(false)}
            onConfirm={() => handleDelete()}
            title={`Delete ${type}`}
            description={`This will delete the ${type} resource ${currData.filename ? currData.filename : currData.uuid}. Are you sure?`}
            confirmButtonText={`Delete`}
            confirmButtonColor={`error`}
          />
        </Grid>
      </Grid>
    </ScrollSheet>
  );
};

export const Images = () => {
  return (
    <MediaResource
      type="images"
      typeUuids="{f43e4fd9-10b7-4432-b947-19273be90815,2ed3c20f-e7b6-4046-8fd1-9292c1604b0b,dc3384a9-ec82-4c31-92dd-9070ab462886,abd54336-5559-43d1-9a09-3c51c4d01c77}"
      title="Images"
      modalType="Image"
    />
  );
};

export const FieldPhotos = ({ parent, title = 'Field Photos' }) => {
  const uuid = useStore((state) => state.currUuid);

  const editTable = 'edit_photo_field';

  // Map the page-side `parent` prop to the corresponding edit_photo_field
  // column. parent_context / parent_asu / parent_find are uuid[]; trench is
  // a scalar uuid.
  let query;
  let parentColumn;
  let parentIsArray = false;
  switch (parent) {
    case 'context':
      query = `list_photo_field?parent_context=cs.{"${uuid}"}&order=position.nullslast,created_at`;
      parentColumn = 'parent_context';
      parentIsArray = true;
      break;
    case 'asu':
      query = `list_photo_field?parent_asu=cs.{"${uuid}"}&order=position.nullslast,created_at`;
      parentColumn = 'parent_asu';
      parentIsArray = true;
      break;
    case 'find':
      // In-situ shots: field photos whose iDig relation names the find. They
      // stay field photos (iiif/field), so the find page lists them apart.
      query = `list_photo_field?parent_find=cs.{"${uuid}"}&order=position.nullslast,created_at`;
      parentColumn = 'parent_find';
      parentIsArray = true;
      break;
    case 'trench':
      query = `list_photo_field?trenches=cs.{"${uuid}"}&order=position.nullslast,created_at`;
      parentColumn = 'parent_trench';
      break;
    default:
      query = `list_photo_field?parent_context=cs.{"${uuid}"}&order=position.nullslast,created_at`;
      parentColumn = 'parent_context';
      parentIsArray = true;
  }
  console.log("FieldPhotos query: ", query);
  return (
    <MediaResource
      type="images"
      subtype="field"
      query={query}
      editTable={editTable}
      title={title}
      modalType="Photo"
      parentColumn={parentColumn}
      parentIsArray={parentIsArray}
    />
  );
};

export const FindPhotos = ({ parent }) => {
  const uuid = useStore((state) => state.currUuid);

  const editTable = 'edit_photo_find';

  const query = `list_photo_find?${parent}=eq.${uuid}&order=position.nullslast,created_at`;

  console.log("FindPhotos query: ", query);
  return (
    <MediaResource
      type="images"
      subtype="find"
      query={query}
      editTable={editTable}
      title="Find Photos"
      modalType="Photo"
      parentColumn={parent}
    />
  );
};

export const BagPhotos = ({ parent, uuid: uuidProp }) => {
  const storeUuid = useStore((state) => state.currUuid);
  const uuid = uuidProp ?? storeUuid;

  const editTable = 'edit_photo_bag';

  const query = `list_photo_bag?${parent}=eq.${uuid}&order=position.nullslast,created_at`;

  console.log("BagPhotos query: ", query);
  return (
    <MediaResource
      type="images"
      subtype="bag"
      query={query}
      editTable={editTable}
      title="Bag Photos"
      modalType="Photo"
      parentColumn={parent}
    />
  );
};

export const VesselPhotos = ({ parent }) => {
  const uuid = useStore((state) => state.currUuid);

  const editTable = 'edit_photo_vessel';

  const query = `list_photo_vessel?${parent}=eq.${uuid}&order=position.nullslast,created_at`;

  console.log("VesselPhotos query: ", query);
  return (
    <MediaResource
      type="images"
      subtype="vessel"
      query={query}
      editTable={editTable}
      title="Vessel Photos"
      modalType="Photo"
      parentColumn={parent}
    />
  );
};

export const Documents = () => {
  return (
    <MediaResource
      type="documents"
      typeUuids="{54bf7600-e772-4775-b729-79f92821e74a,55ce48b3-18eb-4d98-a11a-8c8c7468a905}"
      title="Documents"
      modalType="Document"
    />
  );
};

export const Links = () => {
  return (
    <MediaResource
      type="links"
      typeUuids="{08c7962d-283f-4ff7-91fe-23e28c08d344}"
      title="Web Resources"
      modalType="Website"
    />
  );
};

export const Threed = () => {
  return (
    <MediaResource
      type="threed"
      typeUuids="{06483fe6-591c-4c49-81fd-c820fa280689}"
      title="3D Models"
      modalType="3D Model"
    />
  );
};
