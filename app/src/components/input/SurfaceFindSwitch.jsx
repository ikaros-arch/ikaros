import React from 'react';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import Switch from '@mui/material/Switch';

/**
 * "Surface find: no context" on the New Bag / New Find forms. Turning it on
 * clears the ASU and stops requiring one (helpers/newRecord.js); the form
 * hides its ASU field while it is on.
 */
const SurfaceFindSwitch = ({ checked, onChange }) => (
  <>
    <FormControlLabel
      control={<Switch checked={checked} onChange={(e) => onChange(e.target.checked)} />}
      label="Surface find: no context"
    />
    {checked && (
      <FormHelperText>
        Saved without a context or ASU. The label is printed without that part.
      </FormHelperText>
    )}
  </>
);

export default SurfaceFindSwitch;
