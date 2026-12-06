import React, { useEffect, useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContentText from '@mui/material/DialogContentText';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Autocomplete from '@mui/material/Autocomplete';
import FormControl from '@mui/material/FormControl';
import FormLabel from '@mui/material/FormLabel';
import RadioGroup from '@mui/material/RadioGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import Radio from '@mui/material/Radio';
import Stack from '@mui/material/Stack';
import CircularProgress from '@mui/material/CircularProgress';

import { makeRequest } from 'services/query';

const CONFIDENCE_OPTIONS = [
  { value: 'certain', label: 'Certain' },
  { value: 'possible', label: 'Possible' },
];

/**
 * Dialog for adding a set of selected objects (e.g. pottery sherds) to a
 * vessel — either a brand-new vessel or an existing one — with a confidence
 * level recorded for each addition.
 *
 * Props:
 *  - open: boolean
 *  - onClose: () => void
 *  - onConfirm: ({ mode, vessel, confidence }) => void | Promise<void>
 *      mode: 'new' | 'existing'
 *      vessel: for 'new' -> { identifier, description, vessel_category }
 *              for 'existing' -> selected vessel row from listEndpoint
 *      confidence: 'certain' | 'possible'
 *  - selectedCount: number of selected objects (for the title)
 *  - listEndpoint: PostgREST endpoint that returns existing vessels
 *      (defaults to 'list_vessels' — to be created server-side).
 *  - vesselLabel: human label for the vessel category (default 'vessel')
 *  - vesselCategory: UUID of the default vocab.terms entry of type
 *      'vessel_category' to assign to a newly created vessel. Determined
 *      by where the dialog is opened from (e.g. Pottery sherd table
 *      passes the Pottery UUID).
 */
const AddToVesselDialog = ({
  open,
  onClose,
  onConfirm,
  selectedCount = 0,
  listEndpoint = 'list_vessels',
  vesselLabel = 'vessel',
  vesselCategory = null,
}) => {
  const [mode, setMode] = useState('new');
  const [confidence, setConfidence] = useState('certain');
  const [identifier, setIdentifier] = useState('');
  const [description, setDescription] = useState('');
  const [existingVessels, setExistingVessels] = useState([]);
  const [selectedVessel, setSelectedVessel] = useState(null);
  const [loadingVessels, setLoadingVessels] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reset state when the dialog opens
  useEffect(() => {
    if (open) {
      setMode('new');
      setConfidence('certain');
      setIdentifier('');
      setDescription('');
      setSelectedVessel(null);
    }
  }, [open]);

  // Lazy-load existing vessels when the user picks the 'existing' mode
  useEffect(() => {
    if (!open || mode !== 'existing') return;
    let cancelled = false;
    const load = async () => {
      setLoadingVessels(true);
      try {
        const data = await makeRequest('get', listEndpoint, {}, {});
        if (!cancelled) setExistingVessels(Array.isArray(data) ? data : []);
      } catch (err) {
        // Endpoint may not exist yet; fail soft.
        console.warn(`Could not load existing vessels from ${listEndpoint}:`, err);
        if (!cancelled) setExistingVessels([]);
      } finally {
        if (!cancelled) setLoadingVessels(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [open, mode, listEndpoint]);

  const canConfirm =
    !submitting &&
    ((mode === 'new' && identifier.trim().length > 0) ||
      (mode === 'existing' && selectedVessel));

  const handleConfirm = async () => {
    if (!canConfirm) return;
    const payload = {
      mode,
      confidence,
      vessel: mode === 'new'
        ? {
            identifier: identifier.trim(),
            description: description.trim() || null,
            vessel_category: vesselCategory,
          }
        : selectedVessel,
    };
    try {
      setSubmitting(true);
      await onConfirm?.(payload);
      onClose?.();
    } catch (err) {
      console.error('Failed to add to vessel:', err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        Add {selectedCount} {selectedCount === 1 ? 'object' : 'objects'} to {vesselLabel}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FormControl>
            <FormLabel>Vessel</FormLabel>
            <RadioGroup
              row
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <FormControlLabel value="new" control={<Radio />} label="New vessel" />
              <FormControlLabel value="existing" control={<Radio />} label="Existing vessel" />
            </RadioGroup>
          </FormControl>

          {mode === 'new' && (
            <Stack spacing={2}>
              <TextField
                label="Identifier"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                fullWidth
                autoFocus
              />
              <TextField
                label="Description (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                fullWidth
                multiline
                minRows={2}
              />
            </Stack>
          )}

          {mode === 'existing' && (
            <Autocomplete
              options={existingVessels}
              loading={loadingVessels}
              value={selectedVessel}
              onChange={(_e, value) => setSelectedVessel(value)}
              getOptionLabel={(option) =>
                option?.identifier || option?.label || option?.uuid || ''
              }
              isOptionEqualToValue={(opt, val) => opt?.uuid === val?.uuid}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Select vessel"
                  required
                  slotProps={{
                    ...params.slotProps,

                    input: {
                      ...params.slotProps.input,
                      endAdornment: (
                        <>
                          {loadingVessels ? <CircularProgress size={18} /> : null}
                          {params.slotProps.input.endAdornment}
                        </>
                      ),
                    }
                  }}
                />
              )}
              noOptionsText={loadingVessels ? 'Loading…' : 'No vessels found'}
            />
          )}

          <FormControl>
            <FormLabel>Confidence</FormLabel>
            <RadioGroup
              row
              value={confidence}
              onChange={(e) => setConfidence(e.target.value)}
            >
              {CONFIDENCE_OPTIONS.map((opt) => (
                <FormControlLabel
                  key={opt.value}
                  value={opt.value}
                  control={<Radio />}
                  label={opt.label}
                />
              ))}
            </RadioGroup>
          </FormControl>

          <DialogContentText variant="body2">
            {selectedCount} selected{' '}
            {selectedCount === 1 ? 'object' : 'objects'} will be linked to{' '}
            {mode === 'new' ? 'the new vessel' : 'the selected vessel'} with
            confidence “{confidence}”.
          </DialogContentText>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>Cancel</Button>
        <Button
          onClick={handleConfirm}
          variant="contained"
          color="primary"
          disabled={!canConfirm}
        >
          {submitting ? 'Saving…' : 'Add to vessel'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AddToVesselDialog;
