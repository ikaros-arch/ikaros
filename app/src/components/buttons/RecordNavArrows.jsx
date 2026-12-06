import React from 'react';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import NavigateBeforeIcon from '@mui/icons-material/NavigateBefore';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import { useRecordNav } from 'hooks/useRecordNav';

/**
 * Compact Prev/Next record arrows, meant to sit directly left of
 * PageHeader's "View list" link. Renders with zero requests; see
 * hooks/useRecordNav.js for how neighbours are resolved.
 */
const RecordNavArrows = ({ listTable, idCol = 'uuid', currData, paginated }) => {
  const { prevDisabled, nextDisabled, goPrev, goNext } = useRecordNav({
    listTable, idCol, currData, paginated,
  });

  if (!listTable || !currData?.[idCol]) return null;

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle' }}>
      <Tooltip title="Previous record">
        <span>
          <IconButton
            size="small"
            color="inherit"
            onClick={goPrev}
            disabled={prevDisabled}
          >
            <NavigateBeforeIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Next record">
        <span>
          <IconButton
            size="small"
            color="inherit"
            onClick={goNext}
            disabled={nextDisabled}
          >
            <NavigateNextIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
    </span>
  );
};

export default RecordNavArrows;
