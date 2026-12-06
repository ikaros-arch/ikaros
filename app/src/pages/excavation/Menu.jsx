import React from 'react';
import { useNavigate } from 'react-router-dom';
import { isMobile, isTablet } from 'react-device-detect';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';

import {
  ContextIcon,
  TrenchIcon,
  FindIcon,
  BagIcon,
  ASUIcon,
  MediaIcon,
} from 'components/LocalIcons';
import { useMenuAccess } from 'hooks/useMenuAccess';

// Field-data-entry home menu. Six large, touch-friendly cards that take the
// user straight to the create flow for the most common record types.
//
// Layout: 2 columns x 3 rows on every device, with cards expanding to fill
// all available space (vertically and horizontally). Sizing uses
// `isMobile` / `isTablet` from `react-device-detect` (consistent with the
// rest of the app) rather than CSS media queries.
//
// Row order (top to bottom):
//   1. Add Context   | Add ASU
//   2. Add Find      | Add Bag
//   3. Add Photo     | Add Trench
const ENTRIES = [
  { label: 'Add Context', icon: ContextIcon, route: '/Context/Add', menuId: 'context' },
  { label: 'Add ASU',     icon: ASUIcon,     route: '/Asu/Add',     menuId: 'context' },
  { label: 'Add Find',    icon: FindIcon,    route: '/Find/Add',    menuId: 'find'    },
  { label: 'Add Bag',     icon: BagIcon,     route: '/Bag/Add',     menuId: 'bag'     },
  { label: 'Add Photo',   icon: MediaIcon,   route: '/Media/Add',   menuId: 'media'   },
  { label: 'Add Trench',  icon: TrenchIcon,  route: '/Trench/Add',  menuId: 'trench'  },
];

const MenuCard = ({ label, icon: Icon, route, menuId, iconSize, phone }) => {
  const navigate = useNavigate();
  // canCreate, not canEdit: offline, bags can still be added (Phase I.2).
  const { canCreate } = useMenuAccess(menuId);
  const disabled = !canCreate;

  return (
    <ButtonBase
      onClick={() => navigate(route)}
      focusRipple
      disabled={disabled}
      sx={{
        width: '100%',
        height: '100%',
        borderRadius: 2,
        display: 'block',
      }}
    >
      <Paper
        elevation={disabled ? 1 : 3}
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
          opacity: disabled ? 0.4 : 1,
          filter: disabled ? 'grayscale(100%)' : 'none',
          cursor: disabled ? 'not-allowed' : 'pointer',
          transition: 'transform 80ms ease-out, box-shadow 80ms ease-out',
          '&:hover':  { boxShadow: disabled ? 1 : 6 },
          '&:active': { transform: disabled ? 'none' : 'scale(0.98)' },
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
  );
};

const Menu = () => {
  const phone = isMobile && !isTablet;

  // Larger icon on tablet/desktop; phones keep slightly smaller icons so
  // the label still fits comfortably in a half-width cell.
  const iconSize = phone ? 96 : 128;

  return (
    <Box
      sx={{
        p: { xs: 1.5, sm: 2 },
        width: '100%',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gridTemplateRows: 'repeat(3, 1fr)',
        gap: { xs: 1.5, sm: 2 },
      }}
    >
      {ENTRIES.map((entry) => (
        <MenuCard
          key={entry.route}
          {...entry}
          iconSize={iconSize}
          phone={phone}
        />
      ))}
    </Box>
  );
};

export default Menu;
