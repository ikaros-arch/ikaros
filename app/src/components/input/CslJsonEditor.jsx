import React, { useState, useEffect, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import PropTypes from 'prop-types';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import Grid from '@mui/material/Grid';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CardHeader from '@mui/material/CardHeader';
import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { InputText, SingleSelect, CheckInput, InputDate } from 'components/input/InputFields';

// CSL item types from the schema
const CSL_ITEM_TYPES = [
  'article', 'article-journal', 'article-magazine', 'article-newspaper',
  'bill', 'book', 'broadcast', 'chapter', 'classic', 'collection',
  'dataset', 'document', 'entry', 'entry-dictionary', 'entry-encyclopedia',
  'event', 'figure', 'graphic', 'hearing', 'interview', 'legal_case',
  'legislation', 'manuscript', 'map', 'motion_picture', 'musical_score',
  'pamphlet', 'paper-conference', 'patent', 'performance', 'periodical',
  'personal_communication', 'post', 'post-weblog', 'regulation', 'report',
  'review', 'review-book', 'software', 'song', 'speech', 'standard',
  'thesis', 'treaty', 'webpage'
].map(type => ({
  label: type
    .replace(/[-_]/g, ' ') // Replace both hyphens and underscores with space
    .replace(/\b\w/g, l => l.toUpperCase()), // Capitalize first letter of each word
  value: type
}));

// Core fields that are commonly used
const CORE_FIELDS = {
  'Basic Information': [
    { name: 'id', label: 'ID', type: 'text', required: true },
    { 
      name: 'type',
      label: 'Type',
      type: 'select',
      required: true,
      options: CSL_ITEM_TYPES,
      toolTip: 'CSL definition: https://docs.citationstyles.org/en/stable/specification.html#appendix-iii-types'
    },
    { name: 'title', label: 'Title', type: 'text', required: true },
    { name: 'shortTitle', label: 'Short Title', type: 'text' },
    { name: 'language', label: 'Language', type: 'text' }
  ],
  'Publication Details': [
    { name: 'publisher', label: 'Publisher', type: 'text' },
    { name: 'publisher-place', label: 'Publisher Place', type: 'text' },
    {
      name: 'container-title',
      label: 'Container Title',
      type: 'text',
      toolTip: 'Title of the larger work this item is part of, e.g., journal name, book title'
    },
    { name: 'container-title-short', label: 'Container Title Short', type: 'text' },
    {
      name: 'collection-title',
      label: 'Collection Title',
      type: 'text',
      toolTip: 'Title of the collection holding the item (e.g. the series title for a book; the lecture series title for a presentation)'
    },
    { name: 'edition', label: 'Edition', type: 'text' },
    { name: 'volume', label: 'Volume', type: 'text' },
    { name: 'issue', label: 'Issue', type: 'text' },
    {
      name: 'page',
      label: 'Page',
      type: 'text',
      toolTip: 'Range of pages the item (e.g. a journal article) covers in a container (e.g. a journal issue)'
    },
    { name: 'page-first', label: 'First Page', type: 'text' },
    { name: 'number-of-pages', label: 'Number of Pages', type: 'text' }
  ],
  'Identifiers': [
    { name: 'DOI', label: 'DOI', type: 'text' },
    { name: 'ISBN', label: 'ISBN', type: 'text' },
    { name: 'ISSN', label: 'ISSN', type: 'text' },
    { name: 'PMID', label: 'PMID', type: 'text' },
    { name: 'PMCID', label: 'PMCID', type: 'text' },
    { name: 'URL', label: 'URL', type: 'text' }
  ],
  'Notes & Descriptions': [
    { name: 'abstract', label: 'Abstract', type: 'textarea' },
    { name: 'note', label: 'Note', type: 'textarea' },
    { name: 'annote', label: 'Annotation', type: 'textarea' },
    { name: 'keyword', label: 'Keywords', type: 'text' }
  ]
};

// Name fields for contributors
const NAME_ROLES = [
  'author', 'editor', 'translator', 'director', 'producer', 'performer',
  'composer', 'illustrator', 'interviewer', 'narrator', 'organizer',
  'contributor', 'curator', 'host', 'guest', 'reviewer', 'chair',
  'collection-editor', 'compiler', 'container-author', 'editorial-director',
  'executive-producer', 'original-author', 'recipient', 'reviewed-author',
  'script-writer', 'series-creator'
].map(role => ({ 
  label: role.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase()), 
  value: role 
}));

// Date fields
const DATE_FIELDS = [
  'issued', 'accessed', 'available-date', 'event-date', 'original-date', 'submitted'
].map(field => ({ 
  label: field.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase()), 
  value: field 
}));

/**
 * Component for editing a single name (author, editor, etc.)
 */
const NameEditor = ({ name, onChange, onDelete }) => {
  const handleChange = (field, value) => {
    onChange({ ...name, [field]: value });
  };

  return (
    <Card variant="outlined" sx={{ mb: 1 }}>
      <CardContent sx={{ pt: 1, pb: 1 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            Name Entry
          </Typography>
          <IconButton size="small" onClick={onDelete}>
            <DeleteIcon fontSize="small" />
          </IconButton>
        </Box>
        <Grid container spacing={1}>
          <Grid size={{ xs: 6 }}>
            <InputText
              name="given"
              label="Given Name"
              value={name.given || ''}
              onChange={(e) => handleChange('given', e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <InputText
              name="family"
              label="Family Name"
              value={name.family || ''}
              onChange={(e) => handleChange('family', e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <InputText
              name="suffix"
              label="Suffix"
              value={name.suffix || ''}
              onChange={(e) => handleChange('suffix', e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <InputText
              name="literal"
              label="Literal Name"
              value={name.literal || ''}
              onChange={(e) => handleChange('literal', e.target.value)}
              toolTip="Use for institutional names or when name parts cannot be separated"
            />
          </Grid>
        </Grid>
      </CardContent>
    </Card>
  );
};

/**
 * Component for editing date fields
 */
const DateEditor = ({ date, onChange }) => {
  const handleDatePartsChange = (partIndex, dateIndex, value) => {
    const newDateParts = [...(date['date-parts'] || [[]])];
    if (!newDateParts[partIndex]) newDateParts[partIndex] = [];
    newDateParts[partIndex][dateIndex] = value ? parseInt(value) : undefined;
    onChange({ ...date, 'date-parts': newDateParts });
  };

  const dateParts = date['date-parts'] || [[]];

  return (
    <Grid container spacing={1}>
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" gutterBottom sx={{
          color: "text.secondary"
        }}>
          Date Parts (Year, Month, Day)
        </Typography>
      </Grid>
      <Grid size={{ xs: 4 }}>
        <InputText
          name="year"
          label="Year"
          value={dateParts[0]?.[0] || ''}
          onChange={(e) => handleDatePartsChange(0, 0, e.target.value)}
          validation="integer"
        />
      </Grid>
      <Grid size={{ xs: 4 }}>
        <InputText
          name="month"
          label="Month"
          value={dateParts[0]?.[1] || ''}
          onChange={(e) => handleDatePartsChange(0, 1, e.target.value)}
          validation="integer"
        />
      </Grid>
      <Grid size={{ xs: 4 }}>
        <InputText
          name="day"
          label="Day"
          value={dateParts[0]?.[2] || ''}
          onChange={(e) => handleDatePartsChange(0, 2, e.target.value)}
          validation="integer"
        />
      </Grid>
      <Grid size={{ xs: 6 }}>
        <InputText
          name="literal"
          label="Literal Date"
          value={date.literal || ''}
          onChange={(e) => onChange({ ...date, literal: e.target.value })}
          toolTip="Use for dates that cannot be parsed into parts, e.g., 'Spring 2020'"
        />
      </Grid>
      <Grid size={{ xs: 6 }}>
        <CheckInput
          name="circa"
          label="Circa"
          currData={{ circa: date.circa }}
          setCurrData={(data) => onChange({ ...date, circa: data.circa })}
        />
      </Grid>
    </Grid>
  );
};

/**
 * Main CSL-JSON Editor Component
 */
export const CslJsonEditor = ({ newData, forceUpdate }) => {
  const [cslData, setCslData] = useState({});
  const [selectedFields, setSelectedFields] = useState(new Set(['type', 'title']));
  const [expandedSections, setExpandedSections] = useState(['Basic Information']);
  const isExternalUpdate = useRef(false);

  useEffect(() => {
    if (newData) {
      isExternalUpdate.current = true;
      const parsedValue = newData.format('data', { format: 'object' })[0] || {id: uuidv4()};
      setCslData(parsedValue);
      console.log('CSL Data updated external:', parsedValue);
    }
  }, [newData]);

  useEffect(() => {
    if (isExternalUpdate.current) {
      isExternalUpdate.current = false;
      return;
    }
    if (newData) {
      newData.set(cslData);
      console.log('CSL Data updated internal:', cslData);
      forceUpdate(); // Trigger re-render after updating newData
    }
  }, [cslData]);

  const handleFieldChange = (fieldName, fieldValue) => {
    setCslData(prev => ({ ...prev, [fieldName]: fieldValue }));
  };

  const addField = (fieldName) => {
    setSelectedFields(prev => new Set([...prev, fieldName]));
    
    // Initialize field with appropriate default value
    if (NAME_ROLES.some(role => role.value === fieldName)) {
      setCslData(prev => ({ ...prev, [fieldName]: [] }));
    } else if (DATE_FIELDS.some(field => field.value === fieldName)) {
      setCslData(prev => ({ ...prev, [fieldName]: { 'date-parts': [[]] } }));
    }
  };

  const removeField = (fieldName) => {
    setSelectedFields(prev => {
      const newSet = new Set(prev);
      newSet.delete(fieldName);
      return newSet;
    });
    setCslData(prev => {
      const { [fieldName]: removed, ...rest } = prev;
      return rest;
    });
  };

  const addNameToRole = (role) => {
    const currentNames = cslData[role] || [];
    setCslData(prev => ({
      ...prev,
      [role]: [...currentNames, { given: '', family: '' }]
    }));
  };

  const updateNameInRole = (role, index, nameData) => {
    const currentNames = cslData[role] || [];
    const updatedNames = [...currentNames];
    updatedNames[index] = nameData;
    setCslData(prev => ({ ...prev, [role]: updatedNames }));
  };

  const removeNameFromRole = (role, index) => {
    const currentNames = cslData[role] || [];
    const updatedNames = currentNames.filter((_, i) => i !== index);
    setCslData(prev => ({ ...prev, [role]: updatedNames }));
  };

  const renderField = (field) => {
    const fieldValue = cslData[field.name];

    switch (field.type) {
      case 'select':
        return (
          <SingleSelect
            name={field.name}
            label={field.label}
            currData={cslData}
            setCurrData={setCslData}
            options={field.options}
            optionLabel="label"
            optionValue="value"
            toolTip={field.toolTip}
          />
        );
      case 'textarea':
        return (
          <InputText
            name={field.name}
            label={field.label}
            value={fieldValue || ''}
            onChange={(e) => handleFieldChange(field.name, e.target.value)}
            toolTip={field.toolTip}
          />
        );
      default:
        return (
          <InputText
            name={field.name}
            label={field.label}
            value={fieldValue || ''}
            onChange={(e) => handleFieldChange(field.name, e.target.value)}
            validation={field.validation}
            toolTip={field.toolTip}
          />
        );
    }
  };

  const renderAvailableFields = (sectionFields, sectionName) => {
    const availableFields = sectionFields.filter(field => !selectedFields.has(field.name));
    
    if (availableFields.length === 0) return null;

    return (
      <Box sx={{ mt: 2 }}>
        <Typography variant="body2" gutterBottom sx={{
          color: "text.secondary"
        }}>
          Available {sectionName} Fields:
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
          {availableFields.map(field => (
            <Chip
              key={field.name}
              label={field.label}
              onClick={() => addField(field.name)}
              icon={<AddIcon />}
              variant="outlined"
              size="small"
              clickable
            />
          ))}
        </Stack>
      </Box>
    );
  };

  return (
    <Box>
      <Typography variant="h6" gutterBottom>
        CSL-JSON Citation Editor
      </Typography>
      {/* Core Fields */}
      {Object.entries(CORE_FIELDS).map(([sectionName, sectionFields]) => (
        <Accordion 
          key={sectionName}
          expanded={expandedSections.includes(sectionName)}
          onChange={(_, isExpanded) => {
            setExpandedSections(prev =>
              isExpanded 
                ? [...prev, sectionName]
                : prev.filter(name => name !== sectionName)
            );
          }}
        >
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography variant="subtitle1">{sectionName}</Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Grid container spacing={2}>
              {sectionFields
                .filter(field => selectedFields.has(field.name))
                .map(field => (
                  <Grid key={field.name} size={{ xs: 12, md: 6 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      {renderField(field)}
                      {!field.required && (
                        <IconButton 
                          size="small" 
                          onClick={() => removeField(field.name)}
                          sx={{ alignSelf: 'flex-start', mt: 1 }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>
                  </Grid>
                ))}
            </Grid>
            {renderAvailableFields(sectionFields, sectionName)}
          </AccordionDetails>
        </Accordion>
      ))}
      {/* Name/Contributor Fields */}
      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1">Contributors</Typography>
        </AccordionSummary>
        <AccordionDetails>
          {NAME_ROLES
            .filter(role => selectedFields.has(role.value))
            .map(role => (
              <Box key={role.value} sx={{ mb: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Typography variant="subtitle2">{role.label}</Typography>
                  <Box>
                    <Button
                      size="small"
                      startIcon={<AddIcon />}
                      onClick={() => addNameToRole(role.value)}
                      sx={{ mr: 1 }}
                    >
                      Add {role.label}
                    </Button>
                    <IconButton size="small" onClick={() => removeField(role.value)}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
                {(cslData[role.value] || []).map((name, index) => (
                  <NameEditor
                    key={index}
                    name={name}
                    onChange={(nameData) => updateNameInRole(role.value, index, nameData)}
                    onDelete={() => removeNameFromRole(role.value, index)}
                  />
                ))}
              </Box>
            ))}
          
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" gutterBottom sx={{
              color: "text.secondary"
            }}>
              Available Contributor Roles:
            </Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {NAME_ROLES
                .filter(role => !selectedFields.has(role.value))
                .map(role => (
                  <Chip
                    key={role.value}
                    label={role.label}
                    onClick={() => addField(role.value)}
                    icon={<AddIcon />}
                    variant="outlined"
                    size="small"
                    clickable
                  />
                ))}
            </Stack>
          </Box>
        </AccordionDetails>
      </Accordion>
      {/* Date Fields */}
      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1">Dates</Typography>
        </AccordionSummary>
        <AccordionDetails>
          {DATE_FIELDS
            .filter(field => selectedFields.has(field.value))
            .map(field => (
              <Box key={field.value} sx={{ mb: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Typography variant="subtitle2">{field.label}</Typography>
                  <IconButton size="small" onClick={() => removeField(field.value)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
                <DateEditor
                  date={cslData[field.value] || {}}
                  onChange={(dateData) => handleFieldChange(field.value, dateData)}
                />
              </Box>
            ))}
          
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" gutterBottom sx={{
              color: "text.secondary"
            }}>
              Available Date Fields:
            </Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {DATE_FIELDS
                .filter(field => !selectedFields.has(field.value))
                .map(field => (
                  <Chip
                    key={field.value}
                    label={field.label}
                    onClick={() => addField(field.value)}
                    icon={<AddIcon />}
                    variant="outlined"
                    size="small"
                    clickable
                  />
                ))}
            </Stack>
          </Box>
        </AccordionDetails>
      </Accordion>
      {/* JSON Preview */ false && (
      <Accordion>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="subtitle1">JSON Preview</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Box
            component="pre"
            sx={{
              backgroundColor: 'grey.100',
              p: 2,
              borderRadius: 1,
              overflow: 'auto',
              fontSize: '0.875rem',
              fontFamily: 'monospace'
            }}
          >
            {JSON.stringify(cslData, null, 2)}
          </Box>
        </AccordionDetails>
      </Accordion>
    )}
    </Box>
  );
};

CslJsonEditor.propTypes = {
  value: PropTypes.object,
  onChange: PropTypes.func,
  onValidate: PropTypes.func
};

export default CslJsonEditor;
