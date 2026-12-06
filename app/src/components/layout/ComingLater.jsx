import React from 'react';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import ConstructionIcon from '@mui/icons-material/Construction';

import PageHeader from 'components/layout/PageHeader';
import { PageContent } from 'components/layout/Sheets';

/**
 * A page that is in the menu but not built yet: says so plainly, instead of
 * the link quietly opening some other page (#60). Give a page config
 * `comingLater: '<message>'` and render this in its place.
 *
 * @param {Object} props
 * @param {React.ElementType} [props.IconComponent] - The page's header icon.
 * @param {string} props.title - The page title, as the menu names it.
 * @param {string} props.message - What is coming, and when.
 */
const ComingLater = ({ IconComponent, title, message }) => (
  <>
    <PageHeader IconComponent={IconComponent} title={title} noList />
    <PageContent>
      <Box sx={{ display: 'flex', justifyContent: 'center', width: '100%', p: 2 }}>
        <Paper
          variant="outlined"
          role="status"
          sx={{ maxWidth: 560, width: '100%', p: 3, display: 'flex', gap: 2, alignItems: 'flex-start' }}
        >
          <ConstructionIcon color="action" aria-hidden="true" sx={{ mt: 0.25 }} />
          <Box>
            <Typography variant="h6" component="h2" gutterBottom>
              Coming later
            </Typography>
            <Typography variant="body1" color="text.secondary">
              {message}
            </Typography>
          </Box>
        </Paper>
      </Box>
    </PageContent>
  </>
);

export default ComingLater;
