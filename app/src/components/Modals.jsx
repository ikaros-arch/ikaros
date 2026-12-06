import React, { useState, useEffect } from 'react';
import { Cite, plugins } from "@citation-js/core";
import "@citation-js/plugin-isbn";
import { v4 as uuidv4 } from 'uuid';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Modal from '@mui/material/Modal';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardActionArea from '@mui/material/CardActionArea';
import Typography from '@mui/material/Typography';
import { formatISO } from 'date-fns';
import Collapse from '@mui/material/Collapse';
import IconButton from '@mui/material/IconButton';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import SaveIcon from '@mui/icons-material/Save';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import FindInPageIcon from '@mui/icons-material/FindInPage';
import { useStore } from '@/stores/store';
import { extractGreekTextFromTEI } from 'helpers/tei';
import { MediaInventoryFields, MetadataFields, ResourceFields } from 'components/input/MediaFields';
import { LookupInput, JsonInput } from 'components/input/BibliographyFields';
import { makeRequest } from 'services/query';
import Switch from '@mui/material/Switch';
import FormControlLabel from '@mui/material/FormControlLabel';
import { modalPanelClass } from 'helpers/modalStyle';

const NewMediaModalComponent = ({ type, open, setOpen, editData, editTable='edit_media', setUpdate }) => {
  console.log("Render Media Upload")
  const [newData, setNewData] = useState([]);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const activeActor = useStore(state => state.activeActor);
  const uuid = useStore(state => state.currUuid);
  const entryId = useStore(state => state.currEntryId);

  useEffect(() => {
    if (editData) {
      setNewData(editData);
    }
  }, [editData]);

  //console.log(`Curr ID's: ${uuid} and ${entryId}`)
  const saveMedia = async () => {
    console.log('Saving Media');
    try {
      if (editData) {
        const updateData = {...newData, updated_at: formatISO(new Date()), updated_by: activeActor?.uuid || null};
        const updatedRow = await makeRequest(
                                  'PATCH',
                                  `${editTable}?uuid=eq.${newData.uuid}`,
                                  updateData,
                                  { Prefer: "return=representation" }
                                );
        console.log('Resource updated: ', updatedRow);
        setSnackbarData ({
          "actionType": "save",
          "messageType": "success",
          "messageText": `Resource ${updatedRow[0].uuid} (${type}) updated.`,
        });
      } else {
        const updateData = {
          ...newData,
          parent_type: entryId?.charAt(0) || null,
          parent: uuid || null,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null
        };
        const updatedRow = await makeRequest(
                                  'POST', 
                                  editTable,
                                  updateData, 
                                  { Prefer: "return=representation" }
                                );
        console.log('New resource added updated: ', updatedRow);
        setSnackbarData ({
          "actionType": "save",
          "messageType": "success",
          "messageText": "New media saved."
        });
      }
      setUpdate(true);
    } catch (error) {
      console.log('Error saving data: ', error);
      setSnackbarData ({
        "actionType": "save",
        "messageType": "error",
        "messageText": "Save failed: \n\n" + error.message + " \n " + error.response?.data.message
      });
    }
    setSnackbarOpen(true)
    setNewData([]);
    setOpen(false);
  };

  const cancelUpload = () => {
    setNewData([]);
    setOpen(false);
  };

  return (
      <Modal
        open={open}
        onClose={() => { setOpen(false); }}
        aria-labelledby="new-media-modal"
        aria-describedby="new-media-modal-description"
      >
        <Box className={modalPanelClass()}>
          <Typography id="new-media-modal" variant="h6" component="h2">
            {editData ? 'Edit ' : 'Add New '} {type ? type : 'Media'}
          </Typography>
          <Typography id="new-media-modal-description" sx={{ mt: 2 }}>
            Upload a file or add a link to an online resource.
          </Typography>
          <Grid container spacing={2} >
            <MediaInventoryFields currData={newData} setCurrData={setNewData} type={type} />
            <MetadataFields currData={newData} setCurrData={setNewData} />
            <ResourceFields currData={newData} setCurrData={setNewData} type={type}/>
            <Grid size={{ xs: 6 }}>
              <Card >
                <CardActionArea>
                  <CardContent onClick={() => { saveMedia() }}>
                    <SaveIcon />
                    <Typography gutterBottom variant="subtitle1" component="p">
                      Upload and Save
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Grid>
            <Grid size={{ xs: 6 }}>
              <Card >
                <CardActionArea>
                  <CardContent onClick={() => { cancelUpload() }}>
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

// Create a memoized version
const NewMediaModal = React.memo(NewMediaModalComponent);

const NewBibliographyModalComponent = ({ newData, setNewData, saveData, open, setOpen, edit }) => {
  console.log("Render Bibliography modal");
  const [expanded, setExpanded] = useState(false);
  const [formattedHtml, setFormattedHtml] = useState(""); // State for formatted HTML
  const [updateTrigger, setUpdateTrigger] = useState(0); // Force update trigger

  useEffect(() => {
    setExpanded(edit);
  }, [edit]);

  const handleExpandClick = () => {
    setExpanded(!expanded); // Toggle expanded state
  };

  useEffect(() => {
    if (newData) {
      try {
        //console.log("Formatting new bibliography: ", newData);
        const html = newData.format("bibliography", { format: "html", style: "apa" });
        //console.log("Formatted HTML: ", html);
        setFormattedHtml(html); // Update the state with the formatted HTML
      } catch (error) {
        console.error("Error formatting bibliography: ", error);
        setFormattedHtml("<p>Error formatting bibliography</p>");
      }
    }
  }, [newData, updateTrigger]); // Also trigger when updateTrigger changes

  async function fetchBiblio(source) {
    try {
      const cslJson = newData.format('bibliography');
      //console.log(cslJson);
      const fetchedData = await Cite.async(source); // Fetch data
      setNewData(fetchedData); // Update state after successful async lookup
    } catch (error) {
      console.log('Error fetching citation:', error);
      const customCslJson = [{
        "id": uuidv4(),
        "type": "book",
        "title": source
      }];
      const fetchedCustomData = await Cite.async(customCslJson); // Fetch custom data
      setNewData(fetchedCustomData); // Update state after successful async lookup
    }
  }

  // Alternative: Force update trigger when Cite object is mutated
  const forceUpdate = () => {
    setUpdateTrigger(prev => prev + 1);
  };

  const cancelUpload = () => {
    setNewData(new Cite());
    setOpen(false);
  };

  const biblioFormats = [
    {'value': 'doi', 'label': 'DOI'},
    {'value': 'isbn', 'label': 'ISBN'},
    {'value': 'pubmed', 'label': 'PubMed'},
    {'value': 'wikidata', 'label': 'Wikidata QID'},
    {'value': 'cslJson', 'label': 'CSL-JSON'},
    {'value': 'bibJson', 'label': 'BibJSON'},
    {'value': 'bibTex', 'label': 'BibTeX/BibLaTeX'},
    {'value': 'ris', 'label': 'RIS'},
    {'value': 'cffZenodo', 'label': 'Citation File Format/Zenodo Deposit JSON'},
    {'value': 'other', 'label': 'Other/Manual'}
  ];

  return (
    <Modal
      open={open}
      onClose={() => {
        setOpen(false);
      }}
      aria-labelledby="new-biblio-modal"
      aria-describedby="new-biblio-modal-description"
    >
      <Box className={modalPanelClass()}>
        <Typography id="new-biblio-modal" variant="h6" component="h2">
          {edit ? "Edit" : "Add New"} Bibliographic Item
        </Typography>
        <Grid container spacing={2} sx={{
          padding: 1
        }}>
          <Grid size={{ xs: 12 }}>
            <LookupInput newData={newData} fetchBiblio={fetchBiblio} forceUpdate={forceUpdate} />
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Typography gutterBottom variant="subtitle1" component="p">
              Editable preview (CSL-JSON)
              <IconButton
                onClick={handleExpandClick}
                aria-expanded={expanded}
                size="small"
                aria-label="show more"
              >
                {expanded ? <ExpandLess /> : <ExpandMore />}
              </IconButton>
            </Typography>
            <Collapse in={expanded} timeout="auto" unmountOnExit>
              <JsonInput newData={newData} fetchBiblio={fetchBiblio} forceUpdate={forceUpdate} />
            </Collapse>
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Typography gutterBottom variant="subtitle1" component="p">
              Preview (APA)
            </Typography>
            {/* Render the formatted HTML */}
            <div dangerouslySetInnerHTML={{ __html: formattedHtml }}></div>
          </Grid>
          <Grid size={{ xs: 6 }}>
            <Card>
              <CardActionArea>
                <CardContent onClick={() => saveData()}>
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
                <CardContent onClick={() => cancelUpload()}>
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

// Create a memoized version
const NewBibliographyModal = React.memo(NewBibliographyModalComponent);


const LookupModalComponent = ({ type, dest, open, setOpen }) => {
  console.log("Render Lookup Modal")
  const [greekText, setGreekText] = useState("");
  const [tmId, setTmId] = useState("");
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState({ greekText: true, tmId: false, title: true });
  const [showLineNumbers, setShowLineNumbers] = useState(true);
  const currData = useStore(state => state.currDoc);
  const setCurrData = useStore(state => state.setCurrDoc);

  // Helper to fetch and extract Greek text from papyri.info TEI XML
  const fetchAndExtractGreek = async (source) => {
    setLoading(true);
    setError("");
    setGreekText("");
    setTmId("");
    setTitle("");
    try {
      let url = source.trim();
      // Remove any protocol and ensure https
      url = url.replace(/^https?:\/\//, "");
      const teiUrl = `https://${url}/source`;
      const res = await fetch(teiUrl);
      if (!res.ok) throw new Error("Failed to fetch TEI XML");
      const xml = await res.text();
      const { greekText, tmId, title } = extractGreekTextFromTEI(xml, showLineNumbers);
      if (!greekText && !tmId && !title) {
        setError("No relevant data found in TEI XML.");
      }
      setGreekText(greekText);
      setTmId(tmId);
      //setTitle(`Papyri.info: ${title}`);
      setTitle('Duke Databank of Documentary Papyri, Papyri.info (© CC-BY-3.0)')
    } catch (e) {
      console.error("Error fetching or parsing TEI XML:", e);
      setError("Failed to fetch or parse TEI XML.");
    }
    setLoading(false);
  };

  useEffect(() => {
    if (dest && greekText) {
      fetchAndExtractGreek(dest);
    }
  }, [showLineNumbers]);

  const handleImport = () => {
    if (!setCurrData) return;
    let updated = { ...currData };
    if (checked.greekText && greekText) updated.original_text = greekText;
    if (checked.tmId && tmId) updated.tm_id = tmId;
    if (checked.title && title) updated.original_text_source = title;
    console.log("Updating current data with:", updated);
    setCurrData(updated);
    setOpen(false);
  };

  return (
    <Modal
      open={open}
      onClose={() => { setOpen(false); }}
      aria-labelledby="lookup-modal"
      aria-describedby="lookup-modal-description"
    >
      <Box className={modalPanelClass()}>
        <Typography id="lookup-modal" variant="h6" component="h2">
          Lookup {type ? type : 'resource'}
        </Typography>
        <Grid container spacing={2} >
          <Grid size={{ xs: 12 }}>
            <Card >
              <CardActionArea>
                <CardContent onClick={() => { fetchAndExtractGreek(dest) }} disabled={loading}>
                  <FindInPageIcon />
                  <Typography gutterBottom variant="subtitle1" component="p">
                    {loading ? "Loading..." : "Import from papyri.info"}
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
          <Grid size={{ xs: 12 }}>
            <Box sx={{ mt: 2 }}>
              {error && <Typography color="error" variant="body2">{error}</Typography>}
              {(greekText || tmId || title) && (
                <Box sx={{ mt: 2 }}>
                  {greekText && (
                    <Box sx={{ mb: 2 }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={checked.greekText}
                          onChange={e => setChecked(c => ({ ...c, greekText: e.target.checked }))}
                        />
                        <Typography variant="subtitle2" component="span" sx={{ ml: 1 }}>Extracted Greek Text</Typography>
                      </label>
                      <FormControlLabel
                        control={
                          <Switch
                            checked={showLineNumbers}
                            onChange={e => setShowLineNumbers(e.target.checked)}
                            color="primary"
                          />
                        }
                        label="Show line numbers"
                        sx={{ ml: 2}}
                      />
                      <Box sx={{ whiteSpace: 'pre-wrap', border: '1px solid #ccc', borderRadius: 1, p: 1, mb: 1, fontFamily: 'serif', fontSize: 16 }}>
                        {greekText}
                      </Box>
                    </Box>
                  )}
                  {tmId && (
                    <Box sx={{ mb: 2 }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={checked.tmId}
                          onChange={e => setChecked(c => ({ ...c, tmId: e.target.checked }))}
                        />
                        <Typography variant="subtitle2" component="span" sx={{ ml: 1 }}>Trismegistos ID</Typography>
                      </label>
                      <Box sx={{ border: '1px solid #ccc', borderRadius: 1, p: 1, mb: 1, fontFamily: 'monospace', fontSize: 16 }}>
                        {tmId}
                      </Box>
                    </Box>
                  )}
                  {title && (
                    <Box sx={{ mb: 2 }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={checked.title}
                          onChange={e => setChecked(c => ({ ...c, title: e.target.checked }))}
                        />
                        <Typography variant="subtitle2" component="span" sx={{ ml: 1 }}>Original Language Source</Typography>
                      </label>
                      <Box sx={{ border: '1px solid #ccc', borderRadius: 1, p: 1, mb: 1, fontFamily: 'monospace', fontSize: 16 }}>
                        {title}
                      </Box>
                    </Box>
                  )}
                </Box>
              )}
            </Box>
          </Grid>
          <Grid size={{ xs: 6 }}>
            <Card >
              <CardActionArea>
                <CardContent onClick={() => { handleImport() }}>
                  <AddIcon />
                  <Typography gutterBottom variant="subtitle1" component="p">
                    Add Selected Fields
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
          <Grid size={{ xs: 6 }}>
            <Card >
              <CardActionArea>
                <CardContent onClick={() => { setOpen(false) }}>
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

// Create a memoized version
const LookupModal = React.memo(LookupModalComponent);

export { NewMediaModal, NewBibliographyModal, LookupModal };