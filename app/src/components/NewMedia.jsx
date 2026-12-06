import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isMobile, isTablet } from 'react-device-detect';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';

import PhotoModal from 'components/sheets/excavation/media/PhotoModal';
import { ContextIcon, FindIcon, BagIcon, VesselIcon } from 'components/LocalIcons';
import { useExcavationData } from 'hooks/getData';

/**
 * Quick-add Photo entry point for the field home menu (`/Media/Add`).
 *
 * Renders a small media-type picker (Field / Find / Bag / Vessel) using
 * the same big-card pattern as the home Menu. Picking a type opens the
 * existing `PhotoModal` configured for that subtype, which handles the
 * actual form + upload + POST.
 *
 * For Find / Bag / Vessel photos there is no implicit parent record when
 * starting from the home menu — the user picks the parent inside the
 * form fields. Field photos are the most common in-field case and let
 * the user attach trench / context / ASU directly in the modal.
 */
const SUBTYPES = [
  { key: 'field',  label: 'Field Photo',  icon: ContextIcon },
  { key: 'find',   label: 'Find Photo',   icon: FindIcon    },
  { key: 'bag',    label: 'Bag Photo',    icon: BagIcon     },
  { key: 'vessel', label: 'Vessel Photo', icon: VesselIcon  },
];

const SUBTYPE_TABLE = {
  field:  'edit_photo_field',
  find:   'edit_photo_find',
  bag:    'edit_photo_bag',
  vessel: 'edit_photo_vessel',
};

const NewMedia = () => {
  const navigate = useNavigate();
  const [subtype, setSubtype] = useState(null);
  const [open, setOpen]       = useState(false);
  // Re-fetch the global excavation cache after a photo is saved so the
  // new media row appears in any list/dropdown that pulls from it.
  const refreshExcavationData = useExcavationData();

  const phone = isMobile && !isTablet;
  // Same icon scaling rule as the field-entry home Menu.
  const iconSize = phone ? 96 : 128;

  const handlePick = (key) => {
    setSubtype(key);
    setOpen(true);
  };

  // When the modal closes (either after save or cancel), return to the
  // field-entry home menu. The modal's own snackbar reports save
  // success/failure.
  const handleClose = (next) => {
    setOpen(next);
    if (!next) {
      // Refresh first so any list/dropdown reflects the new photo.
      refreshExcavationData({ live: true }).catch((e) => console.warn('refresh failed', e));
      // Defer navigation a tick so the modal can finish its own state reset.
      setTimeout(() => navigate('/'), 0);
    }
  };

  return (
    <Box
      sx={{
        p: { xs: 1.5, sm: 2 },
        width: '100%',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        display: 'grid',
        // 2x2 on every device, expanding to fill the available space —
        // mirrors the home Menu layout for a consistent touch target size.
        gridTemplateColumns: '1fr 1fr',
        gridTemplateRows: '1fr 1fr',
        gap: { xs: 1.5, sm: 2 },
      }}
    >
      {SUBTYPES.map(({ key, label, icon: Icon }) => (
        <ButtonBase
          key={key}
          onClick={() => handlePick(key)}
          focusRipple
          sx={{
            width: '100%',
            height: '100%',
            borderRadius: 2,
            display: 'block',
          }}
        >
          <Paper
            elevation={3}
            sx={{
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 1.5,
              p: 2,
              borderRadius: 2,
              transition: 'transform 80ms ease-out, box-shadow 80ms ease-out',
              '&:hover':  { boxShadow: 6 },
              '&:active': { transform: 'scale(0.98)' },
            }}
          >
            <Icon size={iconSize} />
            <Typography
              variant={phone ? 'h6' : 'h5'}
              component="div"
              sx={{ textAlign: 'center', fontWeight: 500 }}
            >
              {label}
            </Typography>
          </Paper>
        </ButtonBase>
      ))}

      {subtype && (
        <PhotoModal
          open={open}
          setOpen={handleClose}
          subtype={subtype}
          editTable={SUBTYPE_TABLE[subtype]}
          editData={null}
          setUpdate={() => { /* nothing to refresh from the home menu */ }}
          parentColumn={null}
          parentIsArray={false}
        />
      )}
    </Box>
  );
};

export default NewMedia;
