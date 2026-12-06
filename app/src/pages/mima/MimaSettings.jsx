import React from 'react';
import Masonry from '@mui/lab/Masonry';
import Grid from '@mui/material/Grid';
import Typography from '@mui/material/Typography'; 
import { SettingsIcon } from 'components/LocalIcons';
import { useStore } from '@/stores/store';
import { DataSubEntry, FullPage, PageContent } from 'components/layout/Sheets';
import FormGroup from '@mui/material/FormGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import {
  SingleSelect,
} from 'components/input/InputFields';


const Settings = () => {
  console.log("Render Settings")
  const currData = useStore(state => state.userSettings);
  const setCurrData = useStore(state => state.setUserSettings);
  const userRole = useStore(state => state.userRole);
  const editMode = useStore(state => state.editMode);
  const setEditMode = useStore(state => state.setEditMode);
  const toggleMode = () => setEditMode(!editMode);

  const styles = [
    { name: 'apa', label: 'APA' },
    { name: 'vancouver', label: 'Vancouver' },
    { name: 'harvard1', label: 'Harvard 1' },
  ]
  return (
    <>
      <header className="w3-container" >
        <Typography variant="h5" gutterBottom >
          <SettingsIcon /> Settings
        </Typography>
      </header>
      <PageContent>
        <FullPage>
          <Typography variant="body1" sx={{
            padding: 1
          }} >
            Currently no user configurable settings implemented.
          </Typography>
          <Masonry columns={{ xs: 1, md: 2 }} spacing={2}>
            <DataSubEntry heading={"Preferences"} >
              <Grid size={{ xs: 12, sm: 6 }} >
                <Typography variant="caption" sx={{
                  color: "text.secondary"
                }} >
                  Default mode
                </Typography>
                <FormGroup
                  className={`w3-bar-item w3-padding`}
                  style={{ display: 'flex', alignItems: 'center' }}
                  >
                  <FormControlLabel control={<Switch checked={editMode} onChange={toggleMode} />} label="Edit" />
                </FormGroup>
              </Grid>
              <Grid size={{ xs: 12,  sm: 6 }}>
                  <SingleSelect
                    name="bibliography_style"
                    label="Bibliography Style"
                    currData={currData}
                    setCurrData={setCurrData}
                    options={styles}
                    optionLabel="label"
                    optionValue="name"
                    toolTip='Select bibliography format style. Request other types from https://github.com/citation-style-language/styles'
                  />
              </Grid>
            </DataSubEntry>
            <DataSubEntry heading={"User Profile Data"} >
              <Grid size={{ xs: 12 }}>
                <Typography variant="body1" >
                  Settings for the user account in the database, including username and contact information.
                </Typography>
              </Grid>
            </DataSubEntry>
          </Masonry>
        </FullPage>
      </PageContent>
    </>
  );
};

export default Settings;
