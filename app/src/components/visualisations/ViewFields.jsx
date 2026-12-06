import React from 'react';
import { useNavigate } from 'react-router-dom';
import PropTypes from 'prop-types';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import Divider from '@mui/material/Divider';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import { format, parseISO } from 'date-fns';
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import IconButton from '@mui/material/IconButton';
import LaunchIcon from '@mui/icons-material/Launch';
import ToolTipButton from "components/buttons/ToolTipButton";
import { RenderBooleanView } from 'helpers/renderers';
import { addDaysString } from '@/helpers/transformers';


/**
 * Renders an icon button that opens a link either externally (in a new tab) or internally (using React Router navigation).
 *
 * @component
 * @param {Object} props - Component props.
 * @param {string} props.link - The URL or path to navigate to. If falsy, nothing is rendered.
 * @param {string} props.title - The aria-label for accessibility.
 * @param {string} [props.text] - Optional text. If not provided, renders a default icon button.
 * @returns {JSX.Element|null} Icon button for the link, or null if no link is provided.
 */
const ViewLink = ({ link, title, text }) => {
  const navigate = useNavigate();
  
  if (!link) return null;
  
  // Check if the link is external (starts with http/https or contains ://)
  const isExternalLink = /^https?:\/\//.test(link) || link.includes('://');
  
  const handleClick = () => {
    if (isExternalLink) {
      // Open external links in new tab
      window.open(link, '_blank', 'noopener,noreferrer');
    } else {
      // Navigate internally for relative/internal links
      navigate(link);
    }
  };

  if (!text) 
    return (
      <IconButton
      aria-label={title}
      onClick={() => handleClick(link)}
    >
      <LaunchIcon />
    </IconButton>
    );
  return (
    <IconButton
      aria-label={title}
      onClick={() => handleClick(link)}
      edge="end"
      color={"primary"}
      style={{ padding: '2px', marginRight: '1px', verticalAlign: 'top' }}
    >
      <LaunchIcon style={{ fontSize: '18px' }} />
    </IconButton>
  );
};

/**
 * Renders a Material-UI Chip component with optional link functionality.
 * If a `link` prop is provided, the chip becomes clickable and opens the link.
 * External links are opened in a new tab with appropriate security attributes.
 *
 * @param {Object} props - The component props.
 * @param {string} props.label - The text label to display inside the chip.
 * @param {string} [props.link] - Optional URL to make the chip clickable.
 * @returns {JSX.Element} The rendered Chip component.
 */
const ViewChip = ({ label, link }) => {
  // If link is provided, make the chip clickable and show the launch icon inside
  if (link) {
    const isExternal = /^https?:\/\//.test(link) || link.includes('://');
    return (
      <Chip
        label={label}
        component="a"
        href={link}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
        clickable
        color="primary"
        variant="outlined"
        size="small"
        sx={{
          maxWidth: '100%',
          cursor: 'pointer',
          '& .MuiChip-label': {
            display: 'block',
            whiteSpace: 'normal',
            textOverflow: 'clip',
            overflow: 'visible'
          }
        }}
      />
    );
  }
  // If no link, just render the chip
  return (
    <Chip
      label={label}
      variant="outlined"
      size="small"
      sx={{
        maxWidth: '100%',
        '& .MuiChip-label': {
          display: 'block',
          whiteSpace: 'normal',
          textOverflow: 'clip',
          overflow: 'visible'
        }
      }}
    />
  );
};

ViewChip.propTypes = {
  label: PropTypes.node.isRequired,
  link: PropTypes.string
};

/**
 * ViewText component renders a read-only text display with label and tooltip support.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The value to display.
 * @param {string} [props.link] - Optional link to open in a new tab.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewText component.
 */
export const ViewText = ({ label, value, link, toolTip }) => {

  if (!value) return null;

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack >
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Typography variant="body1" component="div" sx={{ wordBreak: 'break-word' }}>
          {!value ? '—'
          : Array.isArray(value)
            ? value.map((item, idx) => (
                <React.Fragment key={idx}>
                  {item}
                  {Array.isArray(link) && link[idx] ? (
                    <ViewLink
                      link={link[idx]}
                      title={item}
                      text
                    />
                  ) : null}
                  {idx < value.length - 1 ? ', ' : ''}
                </React.Fragment>
              ))
            : (
                <>
                  {value}
                  {typeof link === "string" && (
                    <ViewLink
                      link={link}
                      title={value}
                      text
                    />
                  )}
                </>
              )
          }
        </Typography>
      </Stack>
    </ToolTipButton>
  );
};

ViewText.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  link: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * ViewTextMulti component renders a read-only multiline text display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The value to display.
 * @param {string} [props.link] - Optional link to open in a new tab. 
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewTextMulti component.
 */
export const ViewTextMulti = ({ label, value, link, toolTip, accordion }) => {

  if (!value) return null;

  if (accordion) {
    return (
      <ToolTipButton toolTip={toolTip}>
        <Accordion
          disableGutters
          variant="outlined"
        >
          <AccordionSummary
            expandIcon={<ArrowDownwardIcon />}
          >
              <Typography  sx={{
                color: "text.secondary"
              }}>
                {label}
              </Typography>
              <ViewLink
                link={link}
                title={value}
                text
              />
          </AccordionSummary>
          <AccordionDetails>
            <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', minHeight: '1.5rem' }}>
              {value ? value : '—'}
            </Typography>
          </AccordionDetails>
        </Accordion>
      </ToolTipButton>
    );
  }

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack >
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Typography
          variant="body1"
          sx={{ 
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            minHeight: '1.5rem'
          }}
        >
          {value ? value : '—'}
          <ViewLink
            link={link}
            title={value}
            text
          />
        </Typography>
      </Stack>
    </ToolTipButton>
  );
};

ViewTextMulti.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  link: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * Displays a single object or value with a label.
 * If the value is a primitive, it is shown directly.
 * If the value is an object, its entries are displayed recursively.
 *
 * @param {Object} props - The component props.
 * @param {string} props.label - The label to display above the value.
 * @param {*} props.value - The value to display. Can be a primitive or an object.
 * @returns {JSX.Element|null} The rendered component or null if value is falsy.
 */
export const ViewSingleObject = ({ label, value }) => {

  if (!value) return null;

  return (
    <Stack>
      <Typography variant="caption" sx={{
        color: "text.secondary"
      }}>
        {label}
      </Typography>
      {typeof value !== 'object' ? (
        <Typography>{value}</Typography>
      ) : Object.entries(value).map(([key, value]) => (
        <Box key={key}>
        {typeof value !== 'object' ? (
          <Typography key={key}>{ key ? `${value} (${key})` : value }</Typography>
        ) : (
          <>
            <Typography variant="subtitle2" sx={{ fontStyle: 'italic' }}>{key}:</Typography>
            {Object.entries(value).map(([field, subvalue]) => (
              <Typography key={field}>{`${subvalue} (${field})`}</Typography>
            ))}
          </>
        )
        }
        </Box>
      ))}
    </Stack>
  );
};

ViewSingleObject.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.any
};

/**
 * ViewSingleSelect component renders a read-only single selection display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The selected value.
 * @param {Array} props.options - The array of options.
 * @param {string} props.optionLabel - The key for the option label.
 * @param {string} props.optionValue - The key for the option value.
 * @param {string} [props.link] - Optional link to open in a new tab.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewSingleSelect component.
 */
export const ViewSingleSelect = ({ label, value, options = [], optionLabel, optionValue, link, toolTip }) => {

  if (!value) return null;

  // Check if options is an array of objects or strings
  const isOptionObject = options.length > 0 && typeof options[0] === 'object';
  
  let displayValue = '—';
  if (value) {
    if (isOptionObject) {
      const selectedOption = options.find(option => option[optionValue] === value);
      displayValue = selectedOption ? selectedOption[optionLabel] : value;
    } else {
      displayValue = value;
    }
  }

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack >
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }}>
          {label}
        </Typography>
        <Box >
        {value ? (
          <ViewChip
            label={displayValue}
            link={link}
          />
        ) : (
          <Typography variant="body1">{displayValue}</Typography>
        )}
        </Box>
      </Stack>
    </ToolTipButton>
  );
};

ViewSingleSelect.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  options: PropTypes.array,
  optionLabel: PropTypes.string,
  optionValue: PropTypes.string,
  link: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * ViewMultiSelect component renders a read-only multi-selection display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {Array} props.value - The array of selected values.
 * @param {Array} props.options - The array of options.
 * @param {string} props.optionLabel - The key for the option label.
 * @param {string} props.optionValue - The key for the option value.
 * @param {string} [props.link] - Optional link to open in a new tab.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewMultiSelect component.
 */
export const ViewMultiSelect = ({ label, value = [], options = [], optionLabel, optionValue, link, toolTip }) => {

  if (!value || value.length === 0 || !Array.isArray(value)) return null;

  const selectedOptions = value.map(val => {
    const option = options.find(opt => opt[optionValue] === val);
    return option ? option[optionLabel] : val;
  });

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        {selectedOptions.length > 0 ? (
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            {selectedOptions.map((option, index) => (
              <ViewChip
                key={index}
                label={option}
                link={Array.isArray(link) ? link[index] : undefined}
              />
            ))}
          </Stack>
        ) : (
          <Typography variant="body1">—</Typography>
        )}
      </Stack>
    </ToolTipButton>
  );
};

ViewMultiSelect.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.array,
  options: PropTypes.array,
  optionLabel: PropTypes.string.isRequired,
  optionValue: PropTypes.string.isRequired,
  toolTip: PropTypes.string
};

/**
 * ViewMultiFree component renders a read-only display for free-form multi-values.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {Array} props.value - The array of values.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewMultiFree component.
 */
export const ViewMultiFree = ({ label, value = [], toolTip }) => {

  if (!value || value.length === 0 || !Array.isArray(value)) return null;

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        {(Array.isArray(value) && value?.length > 0) ? (
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }}>
            {value.map((item, index) => (
              <Chip
                key={index}
                label={item}
                variant="outlined"
                size="small"
                sx={{
                  maxWidth: '100%',
                  '& .MuiChip-label': {
                    display: 'block',
                    whiteSpace: 'normal',
                    textOverflow: 'clip',
                    overflow: 'visible'
                  }
                }}
              />
            ))}
          </Stack>
        ) : (
          <Typography variant="body1">—</Typography>
        )}
      </Stack>
    </ToolTipButton>
  );
};

ViewMultiFree.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.array,
  toolTip: PropTypes.string
};

/**
 * ViewCheck component renders a read-only checkbox display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {boolean} props.value - The checkbox state.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewCheck component.
 */
export const ViewCheck = ({ label, value, toolTip }) => {
  if (typeof value !== 'boolean') return null;

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack sx={{ display: 'inline-flex', alignItems: 'flex-start', width: 'auto' }}>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Chip
          label={value ? 'Yes' : 'No'}
          variant="outlined"
          size="small"
          color={value ? 'success' : 'error'}
          sx={{ alignSelf: 'flex-start' }}
        />
      </Stack>
    </ToolTipButton>
  );
};

ViewCheck.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.bool,
  toolTip: PropTypes.string
};

/**
 * ViewToggleButtons component renders a read-only display for toggle button values.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The selected value.
 * @param {Array} props.options - The array of options.
 * @param {string} props.optionLabel - The key for the option label.
 * @param {string} props.optionValue - The key for the option value.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewToggleButtons component.
 */
export const ViewToggleButtons = ({ label, value, options = [], optionLabel, optionValue, toolTip }) => {
  if (!value) return null;

  const selectedOption = options.find(option => option[optionValue] === value);
  const displayValue = selectedOption ? selectedOption[optionLabel] : value || '—';

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Chip 
          label={displayValue}
          variant="outlined"
          size="small"
          color="primary"
        />
      </Stack>
    </ToolTipButton>
  );
};

ViewToggleButtons.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  options: PropTypes.array,
  optionLabel: PropTypes.string.isRequired,
  optionValue: PropTypes.string.isRequired,
  toolTip: PropTypes.string
};

/**
 * ViewDateRange component renders a read-only date range display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The date range value (PostgreSQL format).
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewDateRange component.
 */
export const ViewDateRange = ({ label, value, toolTip }) => {
  if (!value) return null;
  
  function formatMonth(month) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return months[parseInt(month, 10) - 1];
  }
  function normalize(raw) {
    const isBC = /\sBC$/.test(raw);
    return { date: raw.replace(/\sBC$/, ''), era: isBC ? 'BC' : 'AD' };
  }
  function formatDate(dateStr, era) {
    const [yStr, m, d] = dateStr.split('-');
    const year = parseInt(yStr, 10); // remove leading zeros
    // If month-day is 01-01 or 12-31, show only year
    if ((m === '01' && d === '01') || (m === '12' && d === '31')) {
      return era === 'BC' ? `${year} BCE` : `${year}`;
    }
    if (era === 'BC') {
      // Manual for BC
      return `${parseInt(d,10)} ${formatMonth(m)} ${year} BCE`;
    }
    // AD: use date-fns, with non-padded year token 'y'
    try {
      const date = parseISO(dateStr);
      return format(date, 'd MMM y');
    } catch {
      // Fallback manual
      return `${parseInt(d,10)} ${formatMonth(m)} ${year}`;
    }
  }

  let displayValue = '—';

  if (value) {
    try {
      // Accept formats like ["0275-01-01 BC","0225-12-31 BC") or [0275-01-01 BC,0225-12-31 BC)
      const match = value.match(/^\[?"?([0-9\-]+(?: BC)?)"?,"?([0-9\-]+(?: BC)?)"?\)?$/);
      if (match) {
        const startNorm = normalize(match[1]);
        const endNorm = normalize(match[2]); // exclusive
        const endIncl = addDaysString(endNorm.date, endNorm.era, -1); // display inclusive

        const startDisp = formatDate(startNorm.date, startNorm.era);
        const endDisp = endNorm.date ? formatDate(endIncl.date, endIncl.era) : '—';

        displayValue = `${startDisp} — ${endDisp}`;
      }
    } catch (error) {
      console.error('Error parsing date range:', error);
    }
  }

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Typography variant="body1">
          {displayValue}
        </Typography>
      </Stack>
    </ToolTipButton>
  );
};

ViewDateRange.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * ViewDateTime component renders a read-only date-time display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The ISO date string.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewDateTime component.
 */
export const ViewDateTime = ({ label, value, toolTip }) => {
  let displayValue = '—';
  
  if (value) {
    try {
      const date = parseISO(value);
      displayValue = format(date, 'dd MMM yyyy, HH:mm');
    } catch (error) {
      console.error('Error parsing date:', error);
    }
  } else {
    return null;
  }

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Typography variant="body1">
          {displayValue}
        </Typography>
      </Stack>
    </ToolTipButton>
  );
};

ViewDateTime.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * ViewDate component renders a read-only date display.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {string} props.value - The ISO date string.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewDate component.
 */
export const ViewDate = ({ label, value, toolTip }) => {
  let displayValue = '—';
  
  if (value) {
    try {
      const date = parseISO(value);
      displayValue = format(date, 'dd MMM yyyy');
    } catch (error) {
      console.error('Error parsing date:', error);
    }
  } else {
    return null;
  }

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        <Typography variant="body1">
          {displayValue}
        </Typography>
      </Stack>
    </ToolTipButton>
  );
};

ViewDate.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.string,
  toolTip: PropTypes.string
};

/**
 * ViewJsonComments component renders a read-only display for comment arrays.
 *
 * @param {Object} props - The properties object.
 * @param {string} props.label - The label for the field.
 * @param {Array} props.value - The array of comment objects.
 * @param {Array} props.actors - The array of actor objects for reference.
 * @param {string} props.toolTip - The tooltip text to display.
 * @returns {JSX.Element} The rendered ViewJsonComments component.
 */
export const ViewJsonComments = ({ label, value = [], actors = [], terms = {}, toolTip }) => {
  if (!value || value.length === 0) return null;

  const certaintyOptions = terms?.certainty_levels || [];
  const backgroundOptions = terms?.actor_background || [];
  const labelForTerm = (options, val) =>
    options.find(o => o.value === val)?.label || val;

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack>
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        {value.length > 0 ? (
          <Stack spacing={2}>
            {value.map((comment, index) => {
              const actor = actors.find(a => a.uuid === comment.actor);
              return (
                <Card key={index} variant="outlined" sx={{ backgroundColor: 'grey.50' }}>
                  <CardContent sx={{ pb: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                      <Box>
                        <Typography variant="subtitle2" color="primary">
                          {actor ? actor.name : comment.actor}
                        </Typography>
                        {(comment.background || comment.certainty) && (
                          <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                            {comment.background && (
                              <Chip
                                size="small"
                                label={labelForTerm(backgroundOptions, comment.background)}
                              />
                            )}
                            {comment.certainty && (
                              <Chip
                                size="small"
                                variant="outlined"
                                label={`Certainty: ${labelForTerm(certaintyOptions, comment.certainty)}`}
                              />
                            )}
                          </Stack>
                        )}
                      </Box>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {comment.timestamp ? format(parseISO(comment.timestamp), 'dd MMM yyyy, HH:mm') : ''}
                      </Typography>
                    </Box>
                    <Divider sx={{ mb: 1 }} />
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                      {comment.comment}
                    </Typography>
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        ) : (
          <Typography variant="body1" sx={{
            color: "text.secondary"
          }}>
            No comments
          </Typography>
        )}
      </Stack>
    </ToolTipButton>
  );
};

ViewJsonComments.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.array,
  actors: PropTypes.array,
  terms: PropTypes.object,
  toolTip: PropTypes.string
};

export const ViewBoolean = ({ label, value }) => {
  if (!value) return null;

  return (
    <Stack>
      <Typography variant="caption" sx={{
        color: "text.secondary"
      }}>
        {label}
      </Typography>
      <Typography>
        <RenderBooleanView value={value} />
      </Typography>
    </Stack>
  );
};

export const ViewBoolList = ({ label, value }) => {
  if (!value) return null;

  return (
    <Stack>
      <Typography variant="caption" sx={{
        color: "text.secondary"
      }}>
        {label}
      </Typography>
      <Stack direction="row" spacing={0} sx={{ flexWrap: 'wrap' }}>
      {value && Object.keys(value).map(key => (
        value[key] && <Chip key={key} variant="outlined" label={key} />
      ))}
      </Stack>
    </Stack>
  );
}

/**
 * Displays location metadata fields in a structured format.
 *
 * @component
 * @param {Object} props
 * @param {Object} props.currData - The current location data to display.
 * @param {string} [props.currData.name] - The name of the location.
 * @param {string} [props.currData.name_modern] - The modern name of the location.
 * @param {Object} [props.currData.authorities] - Linked data authorities for the location.
 * @returns {JSX.Element} Rendered location metadata fields.
 */
export const ViewLocFields = ({ currData }) => {
  console.log("Render ViewLocFields")
  return (
      <DataSubEntry heading={"Location Metadata"}>
        <Grid size={{ xs:12 }}>
          <Stack spacing={2}>
            <Typography variant="body1">
              <strong>Name:</strong> {currData?.name || 'N/A'}
            </Typography>
            <Typography variant="body1">
              <strong>Modern Name:</strong> {currData?.name_modern || 'N/A'}
            </Typography>
            <Typography variant="body1">
              <strong>Authorities:</strong>
            </Typography>
            {currData?.authorities ? (
              Object.entries(currData.authorities).map(([key, value]) => (
                <Typography key={key} variant="body2">
                  <strong>{key}:</strong> {value['dc:title'] || 'N/A'} - <a href={value['dc:identifier']} target="_blank" rel="noopener noreferrer">{value['dc:identifier']}</a>
                </Typography>
              ))
            ) : (
              <Typography variant="body2">
                No Linked Data sources set.
              </Typography>
            )}
          </Stack>
        </Grid>
      </DataSubEntry>
  );
};

export const ViewMarkdown = ({ label, text, toolTip }) => {
  if (!text) return null;

  return (
    <ToolTipButton toolTip={toolTip}>
      <Stack >
        <Typography variant="caption" sx={{
          color: "text.secondary"
        }} >
          {label}
        </Typography>
        { !text ? (
          <Typography variant="body1" >
            —
          </Typography>
        ) : (
          <Paper elevation={1} sx={{ width: '100%', px: 2 }}>
            <Markdown remarkPlugins={[remarkGfm]} style={{ whiteSpace: 'pre-wrap' }}>
              {text ? text.replace(/\n/gi, "  \n") : ''}
            </Markdown>
          </Paper>
        )}
      </Stack>
    </ToolTipButton>
  );
};