import React, { useEffect, useState, lazy } from 'react';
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
import FindInPageIcon from '@mui/icons-material/FindInPage';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import DragIndicator from '@mui/icons-material/DragIndicator';
import { LinearLoading } from '@/components/layout/Loading';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { ScrollSheet } from 'components/layout/Sheets';
import ConfirmationDialog from '@/components/modals/ConfirmationDialog';
import LazyIframePreview from '@/components/visualisations/mima/LazyIframePreview';

const NewMediaModal = lazy(() => import('components/Modals').then(module => ({ default: module.NewMediaModal })));
const LookupModal = lazy(() => import('components/Modals').then(module => ({ default: module.LookupModal })));

const ResourceCard = ({ 
  item,
  index,
  navigate,
  type,
  single,
  setEditData,
  setUpdate,
  setLookupType,
  setLookupDest,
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
  const [showLookup, setShowLookup] = useState(false);
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (item) {
      if (item.link) {
        setUrl(`https://${domain}/resources/redirect?url=${encodeURIComponent(item.url)}`);
      } else {
        setUrl(`https://${domain}/resources/${encodeURIComponent(item.url)}`);
      }
    }
    if (item && item.url && item.url.includes('papyri.info')) {
      setLookupType('Papyri.info');
      setShowLookup(true);
    }
  }, [item]);

  const handleEdit = () => {
    setEditData(item);
  };

  const handleLookup = () => {
    if (item && item.url && item.url.includes('papyri.info')) {
      setLookupDest(item.url);
      setLookupType('Papyri.info');
    }
  };

  const handleDelete = async () => {
    try {
      const deletedRow = await makeRequest('DELETE', `edit_media?uuid=eq.${item.uuid}`,'{}', { Prefer: "return=representation" });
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
            <Link href={item.link ? item.url : url} target="_blank" rel="noopener noreferrer">
              {item.title ? item.title : item.filename ? item.filename : item.url ? item.url : item.uuid}
            </Link>
          </Typography>
        </CardContent>
        {type === 'images' && (
          <CardMedia
            component="img"
            image={url}
            alt="Image preview"
            sx={{ objectFit: 'cover' }}
          />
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
          <IconButton
            aria-label="Open" size="small" onClick={() => navigate(`/Media/${item.uuid}`)}>
            <LaunchIcon />
          </IconButton>
          { showLookup && (
            <IconButton
              aria-label="Lookup" size="small" onClick={() => handleLookup()}>
              <FindInPageIcon />
            </IconButton>
          )}
        </CardActions>
        <Collapse in={expanded} timeout="auto" unmountOnExit>
          {item.description &&
            <Typography variant="body1" sx={{ padding: 1 }}>
                <Typography component="span" sx={{
                  fontStyle: "italic"
                }}>Description:</Typography> {item.description}
            </Typography>
          }
          {item.copyright &&
            <Typography variant="body1" sx={{ padding: 1 }}>
                <Typography component="span" sx={{
                  fontStyle: "italic"
                }}>Copyright:</Typography> {item.copyright}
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

const ViewResourceCard = ({ item, index, navigate, type, single }) => {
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
          {item.copyright &&
            <Typography variant="body1" sx={{ padding: 1 }}>
                <Typography component="span" sx={{
                  fontStyle: "italic"
                }}>Copyright:</Typography> {item.copyright}
            </Typography>
          }
        </CardContent>
        {type === 'images' && !item?.link && (
          <CardMedia
            component="img"
            image={url}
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
            aria-label="Open" size="small" onClick={() => navigate(`/Media/${item.uuid}`)}>
            <LaunchIcon />
          </IconButton>
        </CardActions>
      </Card>
    </Grid>
  );
};

const MediaResource = ({ type, typeUuids, title, modalType }) => {
  const uuid = useStore((state) => state.currUuid);
  const editMode = useStore(state => state.editMode);
  const [open, setOpen] = useState(false);
  const [editData, setEditData] = useState(null);
  const [update, setUpdate] = useState(true);
  const [openLookup, setOpenLookup] = useState(false);
  const [lookupType, setLookupType] = useState(null);
  const [lookupDest, setLookupDest] = useState(null);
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
      const apiTable = userRole === 'anonymous' ? 'edit_media_restricted' : 'edit_media';
      const data = await makeRequest(
        'get',
        // Order: explicit position first (if null, push to end), then created_at
        `${apiTable}?parent=eq.${uuid}&media_type=eq(any).${typeUuids}&order=position.nullslast,created_at`,
        {},
        {}
      );
      // Ensure each item has a position (fallback: index)
      const withPos = data.map((d, i) => ({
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

  useEffect(() => {
    // Trigger fetchMedia whenever uuid changes
    fetchMedia();
  }, [uuid]);

  useEffect(() => {
    // Trigger fetchMedia when update is true
    if (update) {
      console.log("Fetching media due to update state change");
      fetchMedia();
      setUpdate(false); // Reset update to false after fetching
    }
  }, [update]);

  useEffect(() => {
    if (editData) {
      setOpen(true);
    }
  }, [editData]);

  useEffect(() => {
    if (lookupDest) {
      setOpenLookup(true);
    }
  }, [lookupDest]);

  useEffect(() => {
    if (!openLookup) {
      setLookupType(null);
      setLookupDest(null);
    }
  }, [openLookup]);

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
            `edit_media?uuid=eq.${m.uuid}`,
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

  if (!editMode && media.length === 0) {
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
            single={media.length === 1}
          />
        ))}
      </Grid>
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
                single={media.length === 1}
                setEditData={setEditData}
                setUpdate={setUpdate}
                setLookupType={setLookupType}
                setLookupDest={setLookupDest}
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
        <NewMediaModal
          open={open}
          setOpen={setOpen}
          type={modalType}
          editData={editData}
          setUpdate={setUpdate}
        />
      )}
      {openLookup && (
        <LookupModal
          open={openLookup}
          setOpen={setOpenLookup}
          type={lookupType}
          dest={lookupDest}
        />
      )}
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