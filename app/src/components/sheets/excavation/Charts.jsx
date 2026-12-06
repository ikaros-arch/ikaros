import React from 'react';
import Stack from '@mui/material/Stack';
import Divider from '@mui/material/Divider';

import { ScrollSheet } from 'components/layout/Sheets';
import PotteryIntakeChart from 'components/visualisations/PotteryIntakeChart';

/**
 * Charts
 *
 * Right-side sheet that hosts a vertical stack of analytics charts for
 * the current trench. Add new chart components below the divider.
 *
 * Currently includes:
 *   - PotteryIntakeChart: stacked daily pottery weight (last 14 days).
 *
 * Props:
 *   currData : trench row (must expose `title` to drive trench-scoped queries)
 */
const Charts = ({ currData }) => {
  const trench = currData?.title;

  return (
    <ScrollSheet id="charts" heading="Charts" scrollable>
      <Stack spacing={3} sx={{ p: 1 }} divider={<Divider flexItem />}>
        <PotteryIntakeChart trench={trench} days={14} />
        {/* Add further trench-scoped charts here. */}
      </Stack>
    </ScrollSheet>
  );
};

export default Charts;
