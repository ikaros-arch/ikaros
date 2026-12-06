import React from 'react';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import FilterAltIcon from '@mui/icons-material/FilterAlt';
import { Link as RouterLink } from 'react-router-dom';
import { useStore } from '@/stores/store';
import RecordNavArrows from 'components/buttons/RecordNavArrows';

/**
 * Build a human-readable summary of the active data scope for the
 * header badge tooltip.
 */
const scopeSummary = (settings) => {
  const counts = {
    projects: (settings?.scopeProjects || []).length,
    areas: (settings?.scopeAreas || []).length,
    trenches: (settings?.scopeTrenches || []).length,
  };
  const parts = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`);
  return parts.length ? parts.join(' · ') : '';
};

/**
 * PageHeader Component
 *
 * A reusable header component that displays a title with an optional icon
 * and a button to open the table list view. This component abstracts away the common header structure
 * while allowing for specified icon and title customization.
 *
 * @param {Object} props
 * @param {React.ElementType} props.IconComponent - The icon component to display alongside the title.
 * @param {string} props.title - The title text to display in the header.
 * @param {Object} props.currData - The currently selected data.
 * @param {string} [props.listTable] - listTable passed to this page's TableDrawer;
 *   when set, renders Prev/Next record arrows before "View list".
 * @param {string} [props.idCol] - Row id field for listTable. Default 'uuid'.
 * @param {boolean} [props.paginated] - Whether listTable is server-paginated.
 * @param {boolean} [props.noList] - The page has no TableDrawer, so leave out
 *   "View list" (it would open nothing).
 *
 * @returns {JSX.Element} The rendered header component.
 *
 * @example
 * import PageHeader from './PageHeader';
 * import MyIcon from './MyIcon';
 * const MyComponent = ({ navigate, entryId }) => {
 *   const { setTableOpen } = useStore();
 *   return (
 *     <div>
 *       <PageHeader
 *         IconComponent={MyIcon}
 *         title="My Title"
 *         currData={currData}
 *       />
 *     </div>
 *   );
 * };
 */
const PageHeader = ({ IconComponent, title, currData, listTable, idCol, paginated, noList = false }) => {
  const setTableOpen = useStore(state => state.setTableOpen);
  const userSettings = useStore(state => state.userSettings) || {};
  const scopeText = scopeSummary(userSettings);

  return (
    <header className="w3-container">
      <Typography variant="h5" gutterBottom>
        <IconComponent /> {title}{currData?.entry_id && ` \u2014 ${currData.entry_id}:  ${currData.entry_name}`}
        {scopeText && (
          <Tooltip title={`Data scope active: ${scopeText}. Click to edit in Settings.`}>
            <Chip
              component={RouterLink}
              to="/Settings"
              clickable
              size="small"
              icon={<FilterAltIcon />}
              label={scopeText}
              color="warning"
              variant="outlined"
              sx={{ ml: 1, verticalAlign: 'middle' }}
            />
          </Tooltip>
        )}
      </Typography>
      {/* Both elements float right as one unit; flex (not two separate
          w3-right floats) keeps DOM order === visual left-to-right order,
          so the arrows reliably land just left of "View list". */}
      <div className="w3-right" style={{ display: 'flex', alignItems: 'center' }}>
        {listTable && (
          <RecordNavArrows
            listTable={listTable}
            idCol={idCol}
            currData={currData}
            paginated={paginated}
          />
        )}
        {!noList && (
          <a href="#" className="w3-bar-item w3-button w3-padding" type="button" onClick={() => setTableOpen(true)}>
            <i className="fa fa-list fa-fw"></i> View list
          </a>
        )}
      </div>
    </header>
  );
};

export default PageHeader;
