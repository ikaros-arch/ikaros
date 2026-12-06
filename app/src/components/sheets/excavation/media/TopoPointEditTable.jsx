import React, { useState, useEffect, useRef } from 'react';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';

import Grid from '@mui/material/Grid';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardActionArea from '@mui/material/CardActionArea';
import AddIcon from '@mui/icons-material/Add';
import Typography from '@mui/material/Typography';
import Modal from '@mui/material/Modal';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Alert from '@mui/material/Alert';
import Table from '@mui/material/Table';
import TableHead from '@mui/material/TableHead';
import TableBody from '@mui/material/TableBody';
import TableRow from '@mui/material/TableRow';
import TableCell from '@mui/material/TableCell';
import Paper from '@mui/material/Paper';
import SaveIcon from '@mui/icons-material/Save';
import ClearIcon from '@mui/icons-material/Clear';
import UploadFileIcon from '@mui/icons-material/UploadFile';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from 'hooks/useTableSave';
import { makeRequest } from 'services/query';
import { EditTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, standardColDef, selectColDef } from '@/helpers/renderers';

// ── CSV Import Modal ──────────────────────────────────────────────────────────
//
// Expects a CSV with a header row containing (case-insensitive):
//   Name         → identifier
//   Easting      → E (stored as X in geometry)
//   Northing     → N (stored as Y in geometry)
//   Elevation    → Z
//   Description  → description  (optional)
//   Code / Code description are recognised but not imported (no vocab mapping).
//   Any additional columns are silently ignored.
//
// Coordinates are in EPSG:32635 (WGS 84 / UTM Zone 35N).
// Delimiter auto-detected: comma or semicolon (standard CSV exports).

function parseCSVLine(line) {
  // Handles quoted fields (RFC 4180 subset).
  const result = [];
  let cur = '';
  let inQuote = false;
  const delim = line.includes(';') ? ';' : ',';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
      else { inQuote = !inQuote; }
    } else if (ch === delim && !inQuote) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseSurveyCSV(text) {
  const errors = [];
  const rows = [];

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length < 2) {
    errors.push('File appears empty or has no data rows.');
    return { rows, errors };
  }

  // Parse header
  const headers = parseCSVLine(lines[0]).map(h => h.toLowerCase());

  const idx = (names) => {
    for (const name of names) {
      const i = headers.findIndex(h => h === name || h.startsWith(name));
      if (i !== -1) return i;
    }
    return -1;
  };

  const iName  = idx(['name']);
  const iE     = idx(['easting', 'east', 'e']);
  const iN     = idx(['northing', 'north', 'n']);
  const iZ     = idx(['elevation', 'elev', 'z', 'height']);
  const iDesc  = idx(['description', 'desc']);

  const missing = [];
  if (iName < 0) missing.push('Name');
  if (iE    < 0) missing.push('Easting');
  if (iN    < 0) missing.push('Northing');
  if (iZ    < 0) missing.push('Elevation');
  if (missing.length > 0) {
    errors.push(`Required column(s) not found in header: ${missing.join(', ')}.`);
    return { rows, errors };
  }

  lines.slice(1).forEach((line, lineIdx) => {
    const parts = parseCSVLine(line);
    const e = parseFloat(parts[iE]);
    const n = parseFloat(parts[iN]);
    const z = parseFloat(parts[iZ]);

    if (isNaN(e) || isNaN(n) || isNaN(z)) {
      errors.push(`Row ${lineIdx + 2}: non-numeric coordinate — skipped.`);
      return;
    }

    rows.push({
      identifier: parts[iName] ?? '',
      e, n, z,
      description: iDesc >= 0 ? (parts[iDesc] || null) : null,
    });
  });

  return { rows, errors };
}

const modalBoxStyle = {
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: { xs: '95vw', md: 680 },
  maxHeight: '85vh',
  overflowY: 'auto',
  bgcolor: 'background.paper',
  boxShadow: 24,
  borderRadius: 2,
  p: 3,
};

const ImportCSVModal = ({ open, onClose, onImport, parentUuid }) => {
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);

  const fileInputRef = useRef(null);
  const [preview, setPreview] = useState(null);   // { rows, errors }
  const [fileName, setFileName] = useState('');
  const [saving, setSaving] = useState(false);

  // Default type to "Photogrammetry targets" if present in vocab
  const defaultType = terms?.topo_point_type?.find(
    t => t.label?.toLowerCase().includes('photogrammetry')
  )?.value ?? null;

  const reset = () => {
    setPreview(null);
    setFileName('');
    setSaving(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const result = parseSurveyCSV(evt.target.result);
      setPreview(result);
    };
    reader.readAsText(file);
  };

  const handleSave = async () => {
    if (!preview?.rows?.length) return;
    setSaving(true);

    const now = formatISO(new Date());
    const records = preview.rows.map(row => ({
      uuid: uuidv4(),
      identifier: row.identifier,
      description: row.description,
      topo_point_type: defaultType,
      // WKT PointZ — PostgREST / PostGIS will parse this on insert
      geom: `SRID=32635;POINT Z(${row.e} ${row.n} ${row.z})`,  // EPSG:32635 UTM Zone 35N
      parents: parentUuid ? [parentUuid] : null,
      created_at: now,
      updated_at: now,
      updated_by: activeActor?.uuid ?? null,
    }));

    try {
      await makeRequest('POST', 'edit_topo', records, { Prefer: "return=representation" });
      onImport();
      handleClose();
    } catch (err) {
      console.error('Topo import failed:', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose}>
      <Box sx={modalBoxStyle}>
        <Typography variant="h6" gutterBottom>Import targets from CSV</Typography>
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mb: 2
          }}>
          CSV file with header row. Required columns (case-insensitive):<br />
          <code>Name, Easting, Northing, Elevation</code><br />
          Optional: <code>Description</code>. Extra columns are ignored.<br />
          Coordinates must be in <strong>EPSG:32635</strong> (UTM Zone 35N).
        </Typography>

        <Button
          variant="outlined"
          startIcon={<UploadFileIcon />}
          component="label"
          sx={{ mb: 2 }}
        >
          Choose file
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt"
            hidden
            onChange={handleFileChange}
          />
        </Button>
        {fileName && (
          <Typography variant="body2" sx={{ mb: 1 }}>{fileName}</Typography>
        )}

        {preview?.errors?.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {preview.errors.map((e, i) => <div key={i}>{e}</div>)}
          </Alert>
        )}

        {preview?.rows?.length > 0 && (
          <>
            <Typography variant="body2" sx={{ mb: 1 }}>
              <strong>{preview.rows.length}</strong> point(s) ready to import:
            </Typography>
            <Paper variant="outlined" sx={{ maxHeight: 280, overflow: 'auto', mb: 2 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>P</TableCell>
                    <TableCell>E</TableCell>
                    <TableCell>N</TableCell>
                    <TableCell>Z</TableCell>
                    <TableCell>D</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map((row, i) => (
                    <TableRow key={i}>
                      <TableCell>{row.identifier}</TableCell>
                      <TableCell>{row.e}</TableCell>
                      <TableCell>{row.n}</TableCell>
                      <TableCell>{row.z}</TableCell>
                      <TableCell>{row.description ?? ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          </>
        )}

        {preview?.rows?.length === 0 && fileName && (
          <Alert severity="error" sx={{ mb: 2 }}>No valid rows found in file.</Alert>
        )}

        <Grid container spacing={1} sx={{
          justifyContent: "flex-end"
        }}>
          <Grid>
            <Button startIcon={<ClearIcon />} onClick={handleClose} disabled={saving}>
              Cancel
            </Button>
          </Grid>
          <Grid>
            <Button
              variant="contained"
              startIcon={<SaveIcon />}
              onClick={handleSave}
              disabled={saving || !preview?.rows?.length}
            >
              {saving ? 'Importing…' : `Import ${preview?.rows?.length ?? 0} point(s)`}
            </Button>
          </Grid>
        </Grid>
      </Box>
    </Modal>
  );
};

// ── TopoPointEditTable ────────────────────────────────────────────────────────

const TopoPointEditTable = ({ currData }) => {
  const activeActor = useStore(state => state.activeActor);
  const terms = useStore(state => state.terms);

  const [points, setPoints] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [key, setKey] = useState(0);

  const { loadAllData } = useDataLoader();
  const handleSave = useTableSave();

  const parentUuid = currData?.uuid ?? null;

  // Reload after modal closes
  useEffect(() => {
    if (!modalOpen && parentUuid) {
      loadAllData(
        `list_topo?parents=cs.{${parentUuid}}&select=uuid,identifier,topo_point_type,x,y,z,description,status`,
        (data) => {
          // list_topo returns topo_point_type as a label; convert to UUID so
          // the singleSelect column renders and saves correctly.
          const typeTerms = terms?.topo_point_type ?? [];
          setPoints(data.map(row => ({
            ...row,
            topo_point_type:
              typeTerms.find(t => t.label === row.topo_point_type)?.value
              ?? row.topo_point_type,
          })));
        }
      );
      setKey(prev => prev + 1);
    }
  }, [modalOpen, parentUuid]);

  // Keep rowsForUpdate in sync with edits
  useEffect(() => {
    if (points.length === 0) return;
    const now = formatISO(new Date());
    setRowsForUpdate(
      points.map(row => {
        // Destructure out the list_topo computed columns (x, y, z) — they
        // do not exist in edit_topo and must not appear in the POST payload.
        const { x, y, z, ...rest } = Object.fromEntries(
          Object.entries(row).map(([k, v]) => [k, v === '' ? null : v])
        );
        return {
          ...rest,
          // Rebuild geometry from x/y/z so coordinate edits propagate.
          geom: (x != null && y != null && z != null)
            ? `SRID=32635;POINT Z(${x} ${y} ${z})`  // EPSG:32635 UTM Zone 35N
            : null,
          updated_at: now,
          updated_by: activeActor?.uuid ?? null,
        };
      })
    );
  }, [points]);

  const columns = [
    colDef.uuid,
    standardColDef('identifier', 'Id', 1, true),
    {
      field: 'topo_point_type',
      headerName: 'Type',
      flex: 2,
      editable: true,
      type: 'singleSelect',
      valueOptions: terms?.topo_point_type?.map(t => ({ value: t.value, label: t.label })),
      getOptionValue: v => v?.value ?? v,
      getOptionLabel: v => v?.label ?? v,
    },
    {
      field: 'x',
      headerName: 'E',
      flex: 1,
      editable: true,
      type: 'number',
      valueFormatter: (value) => value != null ? Number(value).toFixed(3) : '',
    },
    {
      field: 'y',
      headerName: 'N',
      flex: 1,
      editable: true,
      type: 'number',
      valueFormatter: (value) => value != null ? Number(value).toFixed(3) : '',
    },
    {
      field: 'z',
      headerName: 'Z',
      flex: 1,
      editable: true,
      type: 'number',
      valueFormatter: (value) => value != null ? Number(value).toFixed(3) : '',
    },
    standardColDef('description', 'Description', 3, true),
  ];

  return (
    <ScrollSheet id="targets" heading="Targets" scrollable>
      <Grid container spacing={2}>
        <Grid size={{ xs: 12 }}>
          <Card>
            <CardActionArea onClick={() => setModalOpen(true)}>
              <CardContent>
                <AddIcon />
                <Typography gutterBottom variant="subtitle1">
                  Import targets from CSV
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        </Grid>
        <Grid size={{ xs: 12 }}>
          <EditTable
            key={key}
            columns={columns}
            rows={points}
            setRows={setPoints}
            setRowsForDeletion={setRowsForDeletion}
            handleSave={() => handleSave({
              rowsForUpdate,
              setRowsForDeletion,
              rowsForDeletion,
              endpoint: `edit_topo`,
            })}
          />
        </Grid>
      </Grid>

      <ImportCSVModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onImport={() => setModalOpen(false)}
        parentUuid={parentUuid}
      />
    </ScrollSheet>
  );
};

export default TopoPointEditTable;
