// buttonActions helper module
import { useStore } from '@/stores/store';
import { formatISO } from 'date-fns';
import { formatToPostgresDateRange } from 'helpers/transformers';
import { isUUID } from 'helpers/validation';

function setNested(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  let temp = { ...obj };
  let curr = temp;
  for (const key of keys) {
    curr[key] = { ...(curr[key] || {}) };
    curr = curr[key];
  }
  curr[last] = value;
  return temp;
}

export function handlePress(navigate, target) {
  navigate(target);
};

export function handleInputChange(event, currData, setCurrData) {
  if (!setCurrData) return;
  let { name, value } = event.target;
  try {
    let parsedValue = JSON.parse(value);
    value = parsedValue; // If parse is successful, replace value with parsedValue
  } catch (e) {
    // Parsing failed, value remains as the original string
  }

  let updatedData;
  if (name.includes('.')) {
    updatedData = setNested(currData, name, value === '' ? null : value);
  } else {
    updatedData = { ...currData, [name]: value === '' ? null : value };
  }

  setCurrData(updatedData);
};

export function handleJSONChange(localData, currData, setCurrData, type, parent) {
  if (!setCurrData) return;
  let updatedData = { 
      ...currData, 
      [parent]: {
          ...currData[parent],
          [type]: {
              ...localData
          }
      }
  };
  setCurrData(updatedData);
};

export function handleDateChange(date, name, currData, setCurrData) {
    if (!setCurrData) return;
    const isoDateString = formatISO(date);
    let updatedData = { ...currData, [name]: isoDateString };
    setCurrData(updatedData);
};

export function handleDateRangeChange(dateRange, name, currData, setCurrData) {
  if (!setCurrData) return;
  console.log("handleDateRangeChange");
  console.log(dateRange);

  let formattedDateRange = formatToPostgresDateRange(dateRange);
  console.log("formattedDateRange");
  console.log(formattedDateRange);
  let updatedData = { ...currData, [name]: formattedDateRange };
  console.log("updatedData");
  console.log(updatedData);
  setCurrData(updatedData);
}; 

export function handleCheckChange(event, name, currData, setCurrData) {
  if (!setCurrData) return;
  let updatedData = { ...currData, [name]: event.target.checked };
  setCurrData(updatedData);
};

export function handleAutocompleteChange(event, newValue, name, currData, setCurrData) {
  if (!setCurrData) return;
  const isValueObject = newValue && typeof newValue === 'object';

  let updatedData = { 
    ...currData, 
    [name]: 
      isValueObject 
      ? newValue.uuid 
        ? newValue.uuid 
        : newValue.value 
      : newValue
      || null
    };
  setCurrData(updatedData);
};

export function handleMultiAutocompleteChange(event, newValues, name, currData, setCurrData) {
  if (!setCurrData) return;
  let selectedValues = null;
  console.log("newValues");
  console.log(newValues);
  if(newValues) {
    selectedValues = newValues.map(option =>  option.uuid ? option.uuid : option.value);
  }
  let updatedData = { ...currData, [name]: selectedValues};
  setCurrData(updatedData);
};

export function handleArrayChange(newValues, name, currData, setCurrData) {
  if (!setCurrData) return;
  let updatedData = { ...currData, [name]: newValues};
  setCurrData(updatedData);
};

export function goToRecord(navigate, entry_id) {
  const modules = useStore.getState().modules;

  if (modules.includes("mima")){
    if (isUUID(entry_id) || entry_id.includes('/')) {
      navigate(`./${entry_id}`);
    } else if (entry_id.startsWith('D')) {
      navigate(`/Documentary/${entry_id}`);
    } else if (entry_id.startsWith('L')) {
      navigate(`/Literary/${entry_id}`);
    } else if (entry_id.startsWith('A')) {
      navigate(`/Archaeological/${entry_id}`);
    } else if (entry_id.startsWith('V')) {
      navigate(`/Visual/${entry_id}`);
    } else {
      navigate(`./${entry_id}`)
    }
  } else {
    navigate(`./${entry_id}`)
  }
  return '';
};