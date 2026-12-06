import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import LaunchIcon from '@mui/icons-material/Launch';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import Grid from '@mui/material/Grid';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Rating from '@mui/material/Rating';
import { useStore } from '@/stores/store';
import { linkBuilder, sortStringArray, addDaysString } from '@/helpers/transformers';
import {
  InputText,
  InputTextMulti,
  MultiSelect,
  SingleSelect,
  MultiFree,
  CheckInput
} from 'components/input/InputFields';
import {
  ViewText,
  ViewTextMulti,
  ViewDateRange,
  ViewSingleSelect,
  ViewMultiSelect,
  ViewMultiFree,
  ViewMarkdown
} from 'components/visualisations/ViewFields';
import {
  handleInputChange,
} from 'helpers/buttonActions';
import { TextEditor } from 'components/input/MarkDownEditor'
import { DataSubEntry, DataSubView } from 'components/layout/Sheets';

export const IdFields = ({ currData, setCurrData }) => {
  console.log("Render IdFields")

  if (!setCurrData) {
    return null;
  }

  return (
    <Grid container spacing={1} size={{ xs:12 }} sx={{
      padding: 1
    }}>
      <Grid size={{ xs: 4, sm: 3, md: 3 }}>
        <InputText
          name="entry_id"
          label="Id"
          value={currData?.entry_id}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 8, sm: 9, md: 9 }}>
        <InputText
          name="entry_name"
          label="Name"
          value={currData?.entry_name}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
    </Grid>
  );
};

export const InventoryFields = ({ currData, setCurrData }) => {
  console.log("Render InventoryFields")
  const heading = "Inventory and Publication";
  const userRole = useStore(state => state.userRole);
  
  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewText
          label="Inventory"
          value={currData?.inventory}
        />
        <ViewText
          label="Publication"
          value={currData?.publications}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="inventory"
          label="Inventory"
          value={currData?.inventory}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={2}
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="publications"
          label="Publication"
          value={currData?.publications}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={4}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const DatingFields = ({ currData, setCurrData }) => {
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startEra, setStartEra] = useState("AD");
  const [endEra, setEndEra] = useState("AD");
  const [inputChange, setInputChange] = useState(false);
  const heading = "Dating";

  // Helper function to remove era from the date string
  const formatDateString = (dateString) => {
    // Remove ' BC' if present
    let formatted = dateString.replace(/\s*BC$/, '');
    // Then, replace leading zeros in the year part of the date string.
    //formatted = formatted.replace(/^0+/, '');
    return formatted;
  };

    // Parse the initial date range
  useEffect(() => {
    if(currData?.dating) {
      const initialDateRange = currData.dating;
      const matches = initialDateRange.match(/\[(?:"?)(.*?)(?:"?)\s*,\s*(?:"?)(.*?)(?:"?)\)/);
      if (matches && matches.length === 3) {
        const start = matches[1];
        const end = matches[2];

        // Start: shown as-is (inclusive)
        setStartDate(formatDateString(start));
        setStartEra(start.includes('BC') ? 'BC' : 'AD');

        // End: stored exclusive -> show inclusive (exclusive minus 1 day)
        const storedEndDate = formatDateString(end);
        const storedEndEra = end.includes('BC') ? 'BC' : 'AD';
        const incl = addDaysString(storedEndDate, storedEndEra, -1, true);
        setEndDate(incl.date);
        setEndEra(incl.era);
      } 
    } else {
      setStartDate('');
      setEndDate('');
      setStartEra('AD');
      setEndEra('AD');
    }
  }, [currData]);


  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewDateRange
          label="Termini Post and Ante Quem"
          value={currData?.dating ? currData.dating : ''}
        />
        <ViewTextMulti
          label="Basis for dating"
          value={currData?.dating_notes}
        />
      </DataSubView>
    );
  }

  // Update and format the date range state
  const formatAndSetDateRange = () => {
    // Build start (inclusive) as-is
    const formattedStartDate = `${startDate}${startEra === 'AD' ? '' : ' BC'}`;
    // Build end as exclusive: UI shows inclusive -> store +1 day
    let formattedEndDate = '';
    if (endDate) {
      const excl = addDaysString(endDate, endEra, +1, true);
      formattedEndDate = `${excl.date}${excl.era === 'AD' ? '' : ' BC'}`;
    } else {
      // If no end date entered, keep empty (or decide policy)
      formattedEndDate = '';
    }
    const formattedDateRange = `["${formattedStartDate}", "${formattedEndDate}")`;
    updateCurrData(formattedDateRange);
  };

  useEffect(() => {
    if(inputChange){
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
      let updatedData = { ...currData, dating: formattedDateRange === '' ? null : formattedDateRange };
      setCurrData(updatedData);
    }
  };


  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 6, sm: 6, md: 8, xl: 4 }}>
        <InputText
          name="startDate"
          label="Terminus Post Quem (YYYY-MM-DD)"
          value={startDate}
          onBlur={handleStartDateChange}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 4, xl: 2 }}>
        <ToggleButtonGroup
          value={startEra}
          exclusive
          onChange={handleStartEraChange}
        >
          <ToggleButton value="AD">CE</ToggleButton>
          <ToggleButton value="BC">BCE</ToggleButton>
        </ToggleButtonGroup>
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 8, xl: 4 }}>
        <InputText
          name="endDate"
          label="Terminus Ante Quem (YYYY-MM-DD)"
          value={endDate}
          onBlur={handleEndDateChange}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 4, xl: 2 }}>
        <ToggleButtonGroup
          value={endEra}
          exclusive
          onChange={handleEndEraChange}
        >
          <ToggleButton value="AD">CE</ToggleButton>
          <ToggleButton value="BC">BCE</ToggleButton>
        </ToggleButtonGroup>
      </Grid>
      <Grid size={{ xs: 12 }} >
        <InputTextMulti
          name="dating_notes"
          label="Basis for dating"
          value={currData?.dating_notes}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={2}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const PlaceFields = ({ currData, setCurrData }) => {
  const places = useStore(state => state.places);
  const navigate = useNavigate();
  const heading = "Location";

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewSingleSelect
          label="Place"
          value={currData?.place}
          options={places}
          optionLabel="name"
          optionValue="uuid"
          link={`../Vocabulary/Place/${currData?.place}`}
        />
        <ViewText
          label="Place source"
          value={currData?.place_source}
        />
        <ViewTextMulti
          label="Place comment"
          value={currData?.place_comment}
        />
      </DataSubView>
    );
  }

  return (
      <DataSubEntry heading={heading}>
        <Grid size={{ xs: 8, sm: 3, md: 8, xl: 6 }}>
          <SingleSelect
            name="place"
            label="Place"
            currData={currData}
            setCurrData={setCurrData}
            options={places}
            optionLabel="name"
            optionValue="uuid"
            endAdornment={(
              <InputAdornment position="end">
                <IconButton
                  aria-label="Open"
                  onClick={() => currData?.place && navigate(`/Vocabulary/Place/${currData.place}`)}
                  edge="end"
                >
                  <LaunchIcon />
                </IconButton>
              </InputAdornment>
            )}
          />
        </Grid> 
        <Grid size={{ xs: 4, sm: 6, md: 4, xl: 6 }} >
          <InputText
            name="place_source"
            label="Place source"
            value={currData?.place_source}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          />
        </Grid>
        <Grid size={{ xs: 12 }} >
          <InputTextMulti
            name="place_comment"
            label="Place comment"
            value={currData?.place_comment}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
            rows={3}
          /> 
        </Grid>
      </DataSubEntry>
  );
};

export const PrisonFields = ({ currData, setCurrData }) => {
  const terms = useStore(state => state.terms);
  const heading = "Prison Data";

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewText
          label="Length of incarceration"
          value={currData?.incarceration_length}
        />
        <ViewText
          label="Carceral language"
          value={currData?.carceral_language}
        />
        <ViewText
          label="Named carceral facility"
          value={currData?.prison_name}
        />
        <ViewSingleSelect
          label="Type of carceral facility"
          value={currData?.prison_type}
          options={terms.prison_type}
          optionLabel="term_name"
          optionValue="uuid"
          link={`../Vocabulary/Term/${currData?.prison_type}`}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 4 }} >
        <InputText
          name="incarceration_length"
          label="Length of incarceration"
          value={currData?.incarceration_length}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 8 }} >
        <InputText
          name="carceral_language"
          label="Carceral language"
          value={currData?.carceral_language}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 8 }} >
        <InputText
          name="prison_name"
          label="Named carceral facility"
          value={currData?.prison_name}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, xl: 4 }} >
        <SingleSelect
          name="prison_type"
          label="Type of carceral facility"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.prison_type}
          optionLabel="term_name" 
          optionValue="uuid" 
        />
      </Grid>
    </DataSubEntry>
  );
};

export const AMIFields = ({ currData, setCurrData }) => {
  const terms = useStore(state => state.terms);
  const heading = "AMI Metadata";
  const sortedBookAppearance = useMemo(
    () => sortStringArray(currData?.book_appearance),
    [currData?.book_appearance]
  );

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewMultiSelect
          label="Tags"
          value={currData?.tag}
          options={terms.tag}
          optionLabel="term_name"
          optionValue="uuid"
          link={linkBuilder(currData?.tag, '../Vocabulary/Term/')}
        />
        <ViewText
          label={
            <>Appearance in <Box component='span' sx={{
              fontStyle: 'italic'
            }}>Ancient Mediterranean Incarceration</Box></>
          }
          value={sortedBookAppearance}
          toolTip={"Page numbers, chapters or sections referring to appearance in Ancient Mediterranean Incarceration."}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12, sm: 6, xl: 8 }} >
        <MultiSelect
          name="tag"
          label="Tags"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.tag}
          optionLabel="term_name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 6, xl: 4 }} >
        <MultiFree
          name="book_appearance"
          label={
            <>Appearance in <Box component='span' sx={{
              fontStyle: 'italic'
            }}>Ancient Mediterranean Incarceration</Box></>
          }
          currData={currData}
          setCurrData={setCurrData}
          toolTip={"Page numbers, chapters or sections referring to appearance in Ancient Mediterranean Incarceration."}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const BookFields = ({ currData, setCurrData }) => {
  const terms = useStore(state => state.terms);
    if (!setCurrData) {
      return (
        <DataSubView heading={heading} rolling >
          <Box>
            <Typography component="legend">Inclusion Candidate</Typography>
            <Rating
              id="inclusion_candidate"
              name="inclusion_candidate"
              value={currData?.inclusion_candidate}
              precision={1}
              max={5}
            />
            <Typography component="span"> {currData?.inclusion_candidate}</Typography>
          </Box>
          <ViewMultiSelect
            label="Index topics"
            value={currData?.index_topic}
            options={terms.index_topic}
            optionLabel="term_name"
            optionValue="uuid"
            link={linkBuilder(currData?.index_topic, '../Vocabulary/Term/')}
          />
          <ViewMultiSelect
            label="Keywords"
            value={currData?.keyword}
            options={terms.keyword}
            optionLabel="term_name"
            optionValue="uuid"
            link={linkBuilder(currData?.keyword, '../Vocabulary/Term/')}
          />
          <ViewMultiFree
            label="Book Appearance"
            value={currData?.book_appearance}
          />
          <ViewText
            label="Book Appearance"
            value={currData?.book_appearance}
          />
        </DataSubView>
      );
    }

  return (
    <DataSubEntry heading={"Book Fields"} >
      <Grid size={{ xs: 12, sm: 6, xl: 3 }} >
          <Typography component="legend">Inclusion Candidate</Typography>
          <Rating
            id="inclusion_candidate"
            name="inclusion_candidate"
            value={currData?.inclusion_candidate}
            onChange={(data) => handleInputChange(data, currData, setCurrData)}
            precision={1}
            max={5}
          />
          <Typography component="span"> {currData?.inclusion_candidate}</Typography>
      </Grid>
      <Grid size={{ xs: 12, sm: 12, xl: 9 }} >
        <MultiSelect
          name="index_topic"
          label="Index topics"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.index_topic}
          optionLabel="term_name"
          optionValue="uuid"
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, xl: 6 }} >
        <MultiSelect
          name="keyword"
          label="Keywords"
          currData={currData}
          setCurrData={setCurrData}
          options={terms.keyword}
          optionLabel="term_name"
          optionValue="uuid" 
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, xl: 6 }} >
        <MultiFree
          name="book_appearance"
          label="Book Appearance"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, xl: 6 }} >
      <InputText
          name="book_appearance"
          label="Appearance in Ancient Mediterranean Incarceration"
          value={currData?.book_appearance}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          toolTip={"Page numbers referring to appearance in Ancient Mediterranean Incarceration."}
        />
      </Grid>
      <Grid size={{ xs: 12 }} >
        <InputText
          name="note_inclusion"
          label="Inclusion note"
          value={currData?.note_inclusion}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid size={{ xs: 3 }} >
        <CheckInput
          name="book_picture"
          label="Include Picture"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      { currData?.book_picture &&
      <>
        <Grid size={{ xs: 9 }} >
          <InputText
            name="book_picture_details"
            label="Picture details"
            value={currData?.book_picture_details}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 12, md: 12, xl: 12 }} >
          <InputText
            label="Caption"
            name="vis_caption"
            value={currData?.vis_caption}
            onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          />
        </Grid>
      </>
      }
    </DataSubEntry>
  );
};

export const TranslationFields = ({ currData, setCurrData }) => {
  const heading = "Translation";

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewMarkdown
          text={currData.translation}
        />
        <ViewText
          label="Translation Source"
          value={currData?.translation_source}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid container spacing={1} size={{ xs:12, xl:12 }} sx={{
        padding: 1
      }}>
        <TextEditor
          id='translation'
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, md: 12, xl: 12 }} >
        <InputText
          name="translation_source"
          label="Translation Source"
          value={currData?.translation_source}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
    </DataSubEntry>
  );
};



export const OriginalTextFields = ({ currData, setCurrData }) => {
  const heading = "Original Language Text";
  const [greekText, setGreekText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const uuid = useStore(state => state.currUuid);

  useEffect(() => {
    // Reset state when currData changes
    if (currData && currData.original_text_source) {
      setGreekText("");
      setLoading(false);
      setError("");
    }
  }, [uuid]);



  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewMarkdown
          text={currData.original_text}
          label={'Text'}
        />
        <ViewText
          label="Source"
          value={currData?.original_text_source}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid container spacing={1} size={{ xs:12, xl:12 }} sx={{
        padding: 1
      }}>
        <TextEditor
          id='original_text'
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, md: 12, xl: 12 }} >
        <InputText
          name="original_text_source"
          label="Original Language Source"
          value={currData?.original_text_source}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const CommentaryFields = ({ currData, setCurrData }) => {
  const userRole = useStore(state => state.userRole);
  const heading = "AMI Database Commentary";

  if (!setCurrData && !currData?.public_commentary) {
    return null;
  }

  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewMarkdown
          text={currData.ami_comment}
          label={'Commentary'}
        />
        {(userRole !== 'anonymous') &&
          <ViewTextMulti
            label="Commentary note"
            value={currData?.note_commentary}
          />
        }
        <ViewMarkdown
          text={currData.commentary}
          label="Other scholarly commentary"
        />
        {(userRole !== 'anonymous') &&
          <ViewTextMulti
            label="Note"
            value={currData?.note_general}
          />
        }
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12 }} >
        <CheckInput
          name="public_commentary"
          label="Make commentary public"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid container spacing={1} size={{ xs:12, xl:12 }} sx={{
        padding: 1
      }}>
        <TextEditor
          id='ami_comment'
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12 }} >
        <InputTextMulti
          name="note_commentary"
          label="Commentary note"
          rows={2}
          value={currData?.note_commentary}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
        />
      </Grid>
      <Grid container spacing={1} size={{ xs:12, xl:12 }}>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          Other scholarly commentary
        </Typography>
        <TextEditor
          id='commentary'
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="note_general"
          label="Note"
          value={currData?.note_general}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={4}
        />
      </Grid>
    </DataSubEntry>
  );
};

export const CopyrightFields = ({ currData, setCurrData }) => {
  console.log("Render CopyrightFields")
  const heading = "Commentary author(s) and copyright information";
  
  if (!setCurrData) {
    return (
      <DataSubView heading={heading} rolling >
        <ViewText
          label="Commentary author(s) and copyright information"
          value={currData?.copyright}
        />
      </DataSubView>
    );
  }

  return (
    <DataSubEntry heading={heading} >
      <Grid size={{ xs: 12 }}>
        <InputTextMulti
          name="copyright"
          label="Commentary author(s) and copyright information"
          value={currData?.copyright}
          onBlur={(data) => handleInputChange(data, currData, setCurrData)}
          rows={3}
        />
      </Grid>
    </DataSubEntry>
  );
};