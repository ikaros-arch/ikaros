import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';

import Grid from '@mui/material/Grid';
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import CardActionArea from '@mui/material/CardActionArea';
import AddIcon from '@mui/icons-material/Add';
import Typography from '@mui/material/Typography';
import Modal from '@mui/material/Modal';

import { useTableSave } from 'hooks/useTableSave';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { EditTable } from 'components/layout/Table';
import NewBag from 'components/NewBag';
import NewObsidianObject from 'components/input/excavation/AnalyseObsidian';
import NewHumanBoneObject from 'components/input/excavation/AnalyseHumanBone';
import NewShellObject from 'components/input/excavation/AnalyseShell';
import { colDef, standardColDef, multiEditColDef, linkColDef } from '@/helpers/renderers';
import { ScrollSheet } from 'components/layout/Sheets';
import { BagList } from 'components/sheets/excavation/bag/BagList';
import AddToVesselDialog from 'components/modals/AddToVesselDialog';
import { makeRequest } from 'services/query';
import { v4 as uuidv4 } from 'uuid';
import { VESSEL_CATEGORY } from '@/helpers/vesselCategories';


export const SherdEditTable = ({ currData: currDataProp } = {}) => {
  console.log("Render SherdEditTable");
  const currBag = useStore(state => state.currBag);
  const currData = currDataProp ?? currBag;
  const terms = useStore(state => state.terms);
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();
  const activeActor = useStore(state => state.activeActor);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const [sherdObjects, setSherdObjects] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [vesselDialogOpen, setVesselDialogOpen] = useState(false);
  const [vesselSelectionIds, setVesselSelectionIds] = useState([]);

  const navigate = useNavigate();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'pot_fabric',
    'pot_fabric_subtype',
    'pot_shape_sherd',
    'pot_decoration',
    'pot_surface',
    'description',
    'updated_at',
    'updated_by',
    'parent',
  ];

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_object_pottery?parent=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setSherdObjects);
    }
  }, [query]);

  useEffect(() => {
    if (sherdObjects.length > 0) {
      const updateData = sherdObjects.map(row => {
        const { ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          parent: currData.uuid,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [sherdObjects]);


  const columns = [
    colDef.uuid,
    linkColDef('uuid', null, '/Analysis/Pottery/'),
    {
      field: 'pot_fabric',
      headerName: 'Fabric',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_fabric
    },
    {
      field: 'pot_fabric_subtype',
      headerName: 'Sub-Fabric',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_fabric_subtype
    },
    {
      field: 'pot_shape_sherd',
      headerName: 'Shape',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.pot_shape_sherd
    },
    multiEditColDef('pot_decoration', terms?.pot_decoration, 'Decoration', 3),
    multiEditColDef('pot_surface', terms?.pot_surface, 'Surface Treatment', 3),
    standardColDef('description', 'Description', 3, true),
  ];

  return (
    <ScrollSheet id="table" heading={"Pottery Objects"} scrollable>
      <Grid container spacing={2} >
        <Grid size={{ xs: 12 }} >
          <Card>
            <CardActionArea>
              <CardContent onClick={() => navigate('/Analysis/Pottery/Bulk')}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Bulk Analyse Pottery
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }} >
          <EditTable
            columns={columns}
            rows={sherdObjects}
            setRows={setSherdObjects}
            setRowsForDeletion={setRowsForDeletion}
            addToVessel
            onAddToVessel={(selectedIds) => {
              setVesselSelectionIds(selectedIds);
              setVesselDialogOpen(true);
            }}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: 'edit_object_pottery'
            })}
          />
        </Grid>
      </Grid>
      <AddToVesselDialog
        open={vesselDialogOpen}
        onClose={() => setVesselDialogOpen(false)}
        selectedCount={vesselSelectionIds.length}
        vesselLabel="pottery vessel"
        vesselCategory={VESSEL_CATEGORY.pottery}
        listEndpoint={`list_vessels?vessel_category=eq.${VESSEL_CATEGORY.pottery}`}
        onConfirm={async ({ mode, vessel, confidence }) => {
          let vesselUuid = mode === 'existing' ? vessel?.uuid : null;
          if (mode === 'new') {
            vesselUuid = uuidv4();
            // POST to the pottery specialisation so the new row lives in
            // prod.vessel_pottery and is editable from the Pottery vessel page.
            await makeRequest(
              'post',
              'edit_vessel_pottery',
              [{
                uuid: vesselUuid,
                identifier: vessel.identifier,
                description: vessel.description,
                vessel_category: vessel.vessel_category,
                created_by: activeActor?.uuid || null,
              }],
              { Prefer: "return=representation" }
            );
          }
          if (vesselUuid && vesselSelectionIds.length > 0) {
            const links = vesselSelectionIds.map(objectUuid => ({
              vessel: vesselUuid,
              object: objectUuid,
              confidence,
              created_by: activeActor?.uuid || null,
            }));
            await makeRequest(
              'post',
              'edit_object_vessel',
              links,
              { Prefer: "return=representation" }
            );
          }
          setSnackbarData({
            severity: 'success',
            message: `Added ${vesselSelectionIds.length} sherd(s) to vessel.`,
          });
          setSnackbarOpen(true);
          setVesselSelectionIds([]);
        }}
      />
    </ScrollSheet>
  );
};

export const FlotationEditTable = ({ currData }) => {
  // Need to figure out how to write to the correct child-tables for records 
  // of potentially multiple different child editTables in the same viewTable.

  console.log("Render FlotationEditTable");
  const terms = useStore(state => state.terms);
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();
  const activeActor = useStore(state => state.activeActor);
  const [flotationBags, setFlotationBags] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [key, setKey] = useState(0);

  const navigate = useNavigate();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'identifier',
    'trench',
    'asu',
    'bag_category',
    'updated_at',
    'updated_by',
  ];

  const bagObject = {
    trench: currData.trench,
    asu: currData.asu,
    bag_origin: 'ee6acd65-ed76-46ed-8951-4fd387ac25ed', //Flotation
    phase: currData.phase,
    status: 'e413d9e8-9e6b-4848-9044-30781950b558', //Cleaned
    parent_bag: currData.uuid,
    created_by: activeActor?.uuid || null,
    geom: currData.geom
  };

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_bag?parent_bag=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setFlotationBags);
    }
  }, [query]);

  useEffect(() => {
    if (flotationBags.length > 0) {
      const updateData = flotationBags.map(row => {
        const { ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          parent_bag: currData.uuid,
          bag_origin: 'ee6acd65-ed76-46ed-8951-4fd387ac25ed', //Flotation
          phase: currData.phase,
          status: 'e413d9e8-9e6b-4848-9044-30781950b558', //Cleaned
          trench: currData.trench,
          asu: currData.asu,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [flotationBags]);


  const columns = [
    colDef.uuid,
    standardColDef('identifier', 'Identifier', 2, true),
    standardColDef('trench', 'Trench', 2),
    standardColDef('asu', 'Context/ASU', 2),
    {
      field: 'bag_category',
      headerName: 'Bag Category',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.bag_category
    },
  ];

  // Increment key to force BagList rerender when modal closes
  useEffect(() => {
    if (!modalOpen) {
      setKey(prev => prev + 1);
    }
  }, [modalOpen]);

  return (
    <ScrollSheet id="table" heading={"Bags from current flot"} scrollable>
      <Grid container spacing={2} >
        <Grid size={{ xs: 12 }} >
          <Card>
            <CardActionArea>
              <CardContent onClick={() => setModalOpen(true)}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Add Bag From Flotation
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }} >
          { false &&(
          <EditTable
            columns={columns}
            rows={flotationBags}
            setRows={setFlotationBags}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: `edit_bag?parent_bag=eq.${currData.uuid}`
            })}
          />
          )}
          <BagList
            key={key}
            parentId={currData?.uuid}
            parent={'flotation'}
          />
        </Grid>
      </Grid>
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        aria-labelledby="add-bag-modal-title"
        aria-describedby="add-bag-modal-description"
      >
        <NewBag
          parent={'Flotation'}
          parentId={currData?.uuid}
          bagObject={bagObject}
          setModalOpen={setModalOpen}
        />
      </Modal>
    </ScrollSheet>
  );
};

export const ObsidianEditTable = ({ currData, parent }) => {

  console.log("Render ObsidianEditTable");
  const terms = useStore(state => state.terms);
  const [query, setQuery] = useState(null);
  const { loadAllData } = useDataLoader();
  const activeActor = useStore(state => state.activeActor);
  const [fragments, setFragments] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [key, setKey] = useState(0);

  const navigate = useNavigate();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'identifier',
    'parent',
    'description',
    'status',
    'analysed_by',
    'obsidian_raw_material',
    'obsidian_blank',
    'obsidian_portion_represented',
    'obsidian_cortex_represented',
    'obsidian_length',
    'obsidian_width',
    'obsidian_thickness',
    'obsidian_platform',
    'obsidian_distal',
    'obsidian_use',
    'obsidian_condition',
    'obsidian_retouch',
    'obsidian_retouch_implements',
    'obsidian_retouch_notch',
    'obsidian_retouch_point',
    'obsidian_interpret_cat',
    'obsidian_comment',
    'obsidian_drawing',
  ];

  const fragObject = {
    parent: parent === 'bag' ? currData.uuid : null,
    artefact_parent: parent === 'find' ? currData.uuid : null,
    status: 'e413d9e8-9e6b-4848-9044-30781950b558', //Cleaned
    analysed_by: activeActor?.uuid || null,
    special_find: parent === 'find' ? true : false,
  };

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_object_obsidian?parent=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setFragments);
    }
  }, [query]);

  useEffect(() => {
    if (fragments.length > 0) {
      const updateData = fragments.map(row => {
        const { ...rest } = row;
        // Replace empty strings with null
        const sanitizedData = Object.fromEntries(
          Object.entries(rest).map(([key, value]) => [key, value === "" ? null : value])
        );
        return {
          ...sanitizedData,
          parent: parent === 'bag' ? currData.uuid : null,
          artefact_parent: parent === 'find' ? currData.uuid : null,
          special_find: parent === 'find' ? true : false,
          status: 'e413d9e8-9e6b-4848-9044-30781950b558', //Cleaned
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [fragments]);


  const columns = [
    colDef.uuid,
    {
      field: 'obsidian_raw_material',
      headerName: 'Material',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.obsidian_raw_material
    },
    {
      field: 'obsidian_blank',
      headerName: 'Blank',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.obsidian_blank
    },
    {
      field: 'obsidian_portion_represented',
      headerName: 'Represented Portion',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.obsidian_portion_represented
    },
    multiEditColDef('obsidian_retouch_implements', terms?.obsidian_retouch, 'Ret. Impl.', 3),
    multiEditColDef('obsidian_retouch_notch', terms?.obsidian_retouch, 'Ret, Notch', 3),
    multiEditColDef('obsidian_retouch_point', terms?.obsidian_retouch, 'Ret. Point', 3),
    standardColDef('obsidian_interpretative', 'Interpret. Cat.', 2, true),
  ];

  // Increment key to force EditTable rerender when modal closes
  useEffect(() => {
    if (!modalOpen) {
      setKey(prev => prev + 1);
    }
  }, [modalOpen]);

  return (
    <ScrollSheet id="table" heading={"Obsidian Objects"} scrollable>
      <Grid container spacing={2} >
        <Grid size={{ xs: 12 }} >
          <Card>
            <CardActionArea>
              <CardContent onClick={() => setModalOpen(true)}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Add Obsidian Object
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }} >
          <EditTable
            key={key}
            columns={columns}
            rows={fragments}
            setRows={setFragments}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: `edit_object_obsidian?parent=eq.${currData.uuid}`
            })}
          />
        </Grid>
      </Grid>
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        aria-labelledby="add-bag-modal-title"
        aria-describedby="add-bag-modal-description"
      >
        <NewObsidianObject
          parent={'Obsidian'}
          parentId={currData?.uuid}
          fragObject={fragObject}
          setModalOpen={setModalOpen}
        />
      </Modal>
    </ScrollSheet>
  );
};
export const HumanBoneEditTable = ({ currData }) => {
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);
  const [bones, setBones] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [query, setQuery] = useState(null);
  const [key, setKey] = useState(0);

  const { loadAllData } = useDataLoader();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'identifier',
    'parent',
    'description',
    'status',
    'analysed_by',
    'bone_name',
    'body_side',
    'bone_quantity',
    'bone_position_plane',
    'bone_orientation',
    'bone_appearance_side',
    'bone_length',
    'bone_circumference_midshaft',
    'bone_width_epicondylar',
    'bone_length_glenoid',
    'specialist_comment',
  ];

  const bagObject = {
    parent: currData?.uuid || null,
    status: 'e413d9e8-9e6b-4848-9044-30781950b558', // Cleaned
    analysed_by: activeActor?.uuid || null,
  };

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_object_bone_human?parent=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setBones);
    }
  }, [query]);

  useEffect(() => {
    if (bones.length > 0) {
      const updateData = bones.map(row => {
        const sanitizedData = Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, v === "" ? null : v])
        );
        return {
          ...sanitizedData,
          parent: currData.uuid,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [bones]);

  const columns = [
    colDef.uuid,
    linkColDef('uuid', null, '/Analysis/HumanBone/'),
    standardColDef('identifier', 'Id', 1, true),
    {
      field: 'bone_name',
      headerName: 'Bone',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.bone_name,
    },
    {
      field: 'body_side',
      headerName: 'Side',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.body_side,
    },
    {
      field: 'bone_quantity',
      headerName: 'Quantity',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.bone_quantity,
    },
    standardColDef('bone_length', 'Length (mm)', 1, true),
    standardColDef('bone_circumference_midshaft', 'Circ. (mm)', 1, true),
    standardColDef('specialist_comment', 'Comments', 3, true),
  ];

  useEffect(() => {
    if (!modalOpen) {
      setKey(prev => prev + 1);
    }
  }, [modalOpen]);

  return (
    <ScrollSheet id="table" heading={"Human Bone Objects"} scrollable>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardActionArea>
              <CardContent onClick={() => setModalOpen(true)}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Add Human Bone Object
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }}>
          <EditTable
            key={key}
            columns={columns}
            rows={bones}
            setRows={setBones}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: `edit_object_bone_human?parent=eq.${currData.uuid}`,
            })}
          />
        </Grid>
      </Grid>
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        aria-labelledby="add-bone-modal-title"
      >
        <NewHumanBoneObject
          parent={'HumanBone'}
          parentId={currData?.uuid}
          bagObject={bagObject}
          setModalOpen={setModalOpen}
        />
      </Modal>
    </ScrollSheet>
  );
};

export const ShellEditTable = ({ currData }) => {
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);
  const [shells, setShells] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [query, setQuery] = useState(null);
  const [key, setKey] = useState(0);

  const { loadAllData } = useDataLoader();
  const handleSave = useTableSave();

  const selectFields = [
    'uuid',
    'identifier',
    'parent',
    'artefact_parent',
    'description',
    'status',
    'analysed_by',
    'family',
    'species',
    'anatomical_id',
    'valve',
    'size_class',
    'state',
    'has_toolmark',
    'tool_detail',
    'perforation',
    'perforation_detail',
    'boring',
    'boring_detail',
    'fire',
    'fire_detail',
    'taphonomic_processes',
    'littoral_zone',
    'environment',
    'substrate',
    'notes',
    'specialist_comment',
  ];

  const bagObject = {
    parent: currData?.uuid || null,
    status: 'e413d9e8-9e6b-4848-9044-30781950b558', // Cleaned
    analysed_by: activeActor?.uuid || null,
  };

  useEffect(() => {
    if (currData && currData.uuid) {
      const selectQuery = selectFields.join(',');
      setQuery(`edit_object_shell?parent=eq.${currData.uuid}&select=${selectQuery}`);
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setShells);
    }
  }, [query]);

  useEffect(() => {
    if (shells.length > 0) {
      const updateData = shells.map(row => {
        const sanitizedData = Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, v === "" ? null : v])
        );
        return {
          ...sanitizedData,
          parent: currData.uuid,
          updated_at: formatISO(new Date()),
          updated_by: activeActor?.uuid || null,
        };
      });
      setRowsForUpdate(updateData);
    }
  }, [shells]);

  const columns = [
    colDef.uuid,
    linkColDef('uuid', null, '/Analysis/Shell/'),
    standardColDef('identifier', 'Id', 1, true),
    {
      field: 'family',
      headerName: 'Family',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_family,
    },
    {
      field: 'species',
      headerName: 'Species',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_species,
    },
    {
      field: 'anatomical_id',
      headerName: 'Anatomical ID',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_anatomical_id,
    },
    {
      field: 'valve',
      headerName: 'Valve',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_valve,
    },
    {
      field: 'size_class',
      headerName: 'Size',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_size,
    },
    {
      field: 'state',
      headerName: 'State',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.shell_state,
    },
    standardColDef('specialist_comment', 'Comments', 3, true),
  ];

  useEffect(() => {
    if (!modalOpen && query) {
      loadAllData(query, setShells);
      setKey(prev => prev + 1);
    }
  }, [modalOpen]);

  return (
    <ScrollSheet id="table" heading={"Shell Objects"} scrollable>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardActionArea>
              <CardContent onClick={() => setModalOpen(true)}>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Add Shell Object
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }}>
          <EditTable
            key={key}
            columns={columns}
            rows={shells}
            setRows={setShells}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: `edit_object_shell?parent=eq.${currData.uuid}`,
            })}
          />
        </Grid>
      </Grid>
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        aria-labelledby="add-shell-modal-title"
      >
        <NewShellObject
          parent={'Shell'}
          parentId={currData?.uuid}
          bagObject={bagObject}
          setModalOpen={setModalOpen}
        />
      </Modal>
    </ScrollSheet>
  );
};
