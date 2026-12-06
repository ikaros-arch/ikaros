import React, { useState, useEffect } from 'react';
import Grid from '@mui/material/Grid';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import LaunchIcon from '@mui/icons-material/Launch';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { useStore } from '@/stores/store';
import { DataSubEntry, DataSubView } from 'components/layout/Sheets';
import {
  InputText,
  InputInteger,
  InputTextMulti,
  SingleSelect,
  CheckInput,
  MultiSelect
} from 'components/input/InputFields';
import {
  ViewText,
  ViewTextMulti,
  ViewSingleSelect,
  ViewMultiSelect,
  ViewCheck,
  ViewDateRange,
} from 'components/visualisations/ViewFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';

export const TermFields = ({ currData, setCurrData, termList }) => {
  console.log("Render TermFields")
  const termTypes = useStore(state => state.termTypes);
  // Parent must be a term of the same type; exclude the term itself so
  // it can't be its own parent.
  const parentOptions = (termList || []).filter(
    t => t?.type && t.type === currData?.type && t.uuid !== currData?.uuid
  );
  //console.log(termTypes)
  //console.log("Term List", termList)

  if (!setCurrData) {
    return (
      <DataSubView>
        <ViewText label="Term" value={currData?.label} />
        <ViewSingleSelect
          label="Type"
          value={currData?.type}
          options={termTypes}
        />
        <ViewSingleSelect
          label="Parent term"
          value={currData?.parent}
          options={parentOptions}
          optionLabel="label"
          optionValue="uuid"
        />
        <ViewText label="Text value" value={currData?.text_value} />
        <ViewText label="Sort order" value={currData?.type_order} />
      </DataSubView>
    );
  }

  return (
    <Grid container spacing={1} sx={{
      padding: 2
    }} >
      <Grid size={{ xs: 12, sm: 6, md: 6 }} >
        <InputText
          name="label"
          label="Term"
          value={currData?.label}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }} >
        <SingleSelect
          name="type"
          label="Type"
          currData={currData}
          setCurrData={setCurrData}
          options={termTypes}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 4 }} >
        <SingleSelect
          name="parent"
          label="Parent term"
          currData={currData}
          setCurrData={setCurrData}
          options={parentOptions}
          optionLabel="label"
          optionValue="uuid"
          toolTip={"Optionally select a parent term of the same type."}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6 }} >
        <InputText
          name="text_value"
          label="Text value"
          value={currData?.text_value}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip={"A text-value for the term used in automated lookups."}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 2 }} >
        <InputInteger
          name="type_order"
          label="Sort order"
          value={currData?.type_order}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          min={0}
          toolTip={"Sort order: a numeric (integer) defining the term's order in the select menus."}
        />
      </Grid>
    </Grid>
  );
};

export const ChronologyFields = ({ currData, setCurrData, chronoList }) => {
  console.log("Render ChronologyFields");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startEra, setStartEra] = useState("CE");
  const [endEra, setEndEra] = useState("CE");
  const [inputChange, setInputChange] = useState(false);

  // Helper function to parse the int4range string
  const parseInt4Range = (rangeString) => {
    const matches = rangeString.match(/\[(.*?),(.*?)\)/);
    if (matches && matches.length === 3) {
      const start = parseInt(matches[1], 10);
      const end = parseInt(matches[2], 10);

      setStartDate(Math.abs(start).toString());
      setEndDate(Math.abs(end).toString());
      setStartEra(start < 0 ? "BCE" : "CE");
      setEndEra(end < 0 ? "BCE" : "CE");
    } else {
      setStartDate("");
      setEndDate("");
      setStartEra("CE");
      setEndEra("CE");
    }
  };

  // Helper function to format the int4range string
  const formatInt4Range = () => {
    const formattedStartDate = startEra === "CE" ? parseInt(startDate, 10) : -parseInt(startDate, 10);
    const formattedEndDate = endEra === "CE" ? parseInt(endDate, 10) : -parseInt(endDate, 10);
    return `[${formattedStartDate},${formattedEndDate})`;
  };

  // Parse the initial date range
  useEffect(() => {
    if (currData?.dating) {
      parseInt4Range(currData.dating);
    } else {
      setStartDate("");
      setEndDate("");
      setStartEra("CE");
      setEndEra("CE");
    }
  }, [currData]);

  // Update and format the date range state
  const formatAndSetDateRange = () => {
    const formattedDateRange = formatInt4Range();
    updateCurrData(formattedDateRange);
  };

  useEffect(() => {
    if (inputChange) {
      formatAndSetDateRange();
      setInputChange(false);
    }
  }, [startDate, endDate, startEra, endEra]);

  // Handle changes in date fields
  const handleStartDateChange = (e) => {
    setStartDate(e.target.value);
    setInputChange(true);
  };

  const handleEndDateChange = (e) => {
    setEndDate(e.target.value);
    setInputChange(true);
  };

  // Handle era changes
  const handleStartEraChange = (event, newStartEra) => {
    if (newStartEra !== null) {
      setStartEra(newStartEra);
      setInputChange(true);
    }
  };

  const handleEndEraChange = (event, newEndEra) => {
    if (newEndEra !== null) {
      setEndEra(newEndEra);
      setInputChange(true);
    }
  };

  const updateCurrData = (formattedDateRange) => {
    if (formattedDateRange !== currData.dating) {
      let updatedData = { ...currData, dating: formattedDateRange === "" ? null : formattedDateRange };
      setCurrData(updatedData);
    }
  };

  if (!setCurrData) {
    return (
      <DataSubView>
        <ViewText label="Name" value={currData?.period_name} />
        <ViewText label="Abbreviation" value={currData?.period_abbrev} />
        <ViewText label="Period code" value={currData?.period_code} />
        <ViewSingleSelect
          label="Parent period"
          value={currData?.parent}
          options={chronoList}
          optionLabel="period_name"
          optionValue="uuid"
        />
        <ViewCheck label="Visible in menus" value={currData?.visible} />
        <ViewText label="Sort order" value={currData?.order} />
        <ViewDateRange label="Dating" value={currData?.dating} />
        <ViewTextMulti
          label="LOD link"
          value={JSON.stringify(currData?.link, null, 4)}
          accordion
        />
      </DataSubView>
    );
  }

  return (
    <Grid container spacing={1} sx={{
      padding: 2
    }} >
      <DataSubEntry >
        <Grid size={{ xs: 12, sm: 12, md: 4 }} >
          <InputText
            name="period_name"
            label="Name"
            value={currData?.period_name}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip={"The name of the chronological period."}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 4 }} >
          <InputText
            name="period_abbrev"
            label="Abbreviation"
            value={currData?.period_abbrev}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip={"The abbreviation of the chronological period, used in drop-down menus."}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 4 }} >
          <InputText
            name="period_code"
            label="Period code"
            value={currData?.period_code}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            toolTip={"Period code (not currently in use)."}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 4 }} >
          <SingleSelect
            name="parent"
            label="Parent period"
            currData={currData}
            setCurrData={setCurrData}
            options={chronoList}
            optionLabel="period_name"
            optionValue="uuid"
            toolTip={"Optionally select a parent period."}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 4 }} >
          <CheckInput
            name="visible"
            label="Visible in menus"
            currData={currData}
            setCurrData={setCurrData}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 4 }} >
          <InputInteger
            name="order"
            label="Sort order"
            value={currData?.order}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            min={0}
            toolTip={"Sort order: a numeric (integer) defining the period's order in the select menus."}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 8, lg: 4 }}>
          <InputText
            name="startDate"
            label="Start Year"
            value={startDate}
            onBlur={handleStartDateChange}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 4, lg: 2 }}>
          <ToggleButtonGroup value={startEra} exclusive onChange={handleStartEraChange}>
            <ToggleButton value="CE">CE</ToggleButton>
            <ToggleButton value="BCE">BCE</ToggleButton>
          </ToggleButtonGroup>
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 8, lg: 4 }}>
          <InputText
            name="endDate"
            label="End Year"
            value={endDate}
            onBlur={handleEndDateChange}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 4, lg: 2 }}>
          <ToggleButtonGroup value={endEra} exclusive onChange={handleEndEraChange}>
            <ToggleButton value="CE">CE</ToggleButton>
            <ToggleButton value="BCE">BCE</ToggleButton>
          </ToggleButtonGroup>
        </Grid>
        <Grid size={{ xs: 12 }} >
          <InputTextMulti
            name="link"
            label="LOD link in json format"
            value={JSON.stringify(currData?.link, null, 4)}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            rows={4}
            toolTip={"LOD link in json format."}
          />
        </Grid>
      </DataSubEntry>
    </Grid>
  );
};

export const ActorFields = ({ currData, setCurrData }) => {
  const userRole = useStore(state => state.userRole);
  console.log("Render ActorFields")

  const roles = [
    {"value":"admin","label":"Admin"}, 
    {"value":"read_write","label":"Write Access"}, 
    {"value":"read_only","label":"Read Access"},
    {"value":"user","label":"User"},
    {"value":"superuser","label":"Superuser"},
    ];

  if (!setCurrData) {
    return (
      <DataSubView>
        <ViewText label="Name" value={currData?.name} />
        <ViewText label="Initials" value={currData?.initials} />
        <ViewText
          label="ORCID ID"
          value={currData?.orcid}
          link={currData?.orcid ? `https://orcid.org/${currData.orcid}` : undefined}
        />
        {userRole === 'admin' && (
          <>
            <ViewText label="Email" value={currData?.email} />
            <ViewMultiSelect
              label="Access roles"
              value={currData?.access}
              options={roles}
              optionLabel="label"
              optionValue="value"
            />
            <ViewCheck label="Active" value={currData?.active} />
          </>
        )}
      </DataSubView>
    );
  }

  return (
    <Grid container spacing={1} sx={{
      padding: 2
    }} >
      <DataSubEntry >
        <Grid size={{ xs: 12, sm: 12, md: 5 }} >
          <InputText
            name="name"
            label="Name"
            value={currData?.name}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 4, md: 2 }}>
          <InputText
            name="initials"
            label="Initials"
            value={currData?.initials}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 8, md: 5 }}>
          <InputText
            name="orcid"
            label="ORCID ID"
            value={currData?.orcid}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            inputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton onClick={() => { window.open(`https://orcid.org/${currData?.orcid}`,'_blank');}} edge="end">
                    <LaunchIcon />
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />
        </Grid>
        {userRole === 'admin' &&
          <>
            <Grid size={{ xs: 12, sm: 12, md: 5 }} >
              <InputText
                name="email"
                label="Email"
                value={currData?.email}
                onBlur={(data) => handleInputChange(data, currData, setCurrData)}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 12, md: 5 }} >
              <MultiSelect
                name="access"
                label="Access roles"
                currData={currData}
                setCurrData={setCurrData}
                options={roles}
                optionLabel="label" 
                optionValue="value" 
              />
            </Grid> 
            <Grid size={{ xs: 3, sm: 12, md: 2 }}>
              <CheckInput
                name="active"
                label="Active"
                currData={currData}
                setCurrData={setCurrData}
              />
            </Grid>
          </>
        }
      </DataSubEntry >
    </Grid>
  );
};