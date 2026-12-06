/**
 * Parses a PostgreSQL daterange string and converts it to an array of JavaScript Date objects.
 *
 * @param {string} range - The PostgreSQL daterange string, e.g., '[2012-06-01,2013-09-15)'.
 * @returns {Array<Date|null>} An array containing the start and end dates as Date objects.
 *                             If the range is null or an empty string, returns [null, null].
 */
export const parsePostgresDateRange = (range) => {
    if (!range || range === '') {
        return [null, null];
    }

    const isExclusiveEnd = range.endsWith(')'); // Check if the range is exclusive on the end
    const strippedRange = range.replace(/[\[\]\(\)]/g, '');
    const [startDateString, endDateString] = strippedRange.split(',');
    const startDate = new Date(startDateString);
    const endDate = new Date(endDateString);

    // Subtract 1 day only if the range is exclusive on the end
    if (endDate && isExclusiveEnd) {
        endDate.setDate(endDate.getDate() - 1);
    }

    return [startDate, endDate];
};

/**
 * Formats an array of two JavaScript Date objects into a PostgreSQL daterange string.
 *
 * Validates dates to ensure they can be properly formatted to string.
 * 
 * @param {Array<Date|null>} dateRange - An array containing the start and end dates as Date objects.
 *                                       If a date is invalid or null, it will be represented as an empty string in the output.
 * @returns {string} The formatted PostgreSQL daterange string, e.g., '[2012-06-01,2013-09-15)'.
 */
export const formatToPostgresDateRange = ([startDate, endDate]) => {
    const isValidDate = (date) => date instanceof Date && !isNaN(date);
  
    const start = isValidDate(startDate) ? startDate.toISOString().split('T')[0] : '';
    const end = isValidDate(endDate) ? endDate.toISOString().split('T')[0] : '';
  
    // Return the formatted range inclusive of both start and end date - [start, end]
    // instead of the standard exclusive end date [start, end)
    return `[${start},${end}]`;
  };

/**
 * Formats a date string by replacing 'BC' with ' BCE' and removing leading zeros.
 *
 * @param {string} dateString - The date string to format.
 * @returns {string} - The formatted date string.
 */
export const formatDateString = (dateString) => {
    let formatted = dateString;
    if (formatted.includes('BC')) {
    formatted = formatted.replace(/\s*BC$/, ' BCE'); // Add space before BC for consistency
    }
    formatted = formatted.replace(/^0+/, ''); // Remove leading zeros
    return formatted;
};

/**
 * Compares two date strings and returns a value indicating their relative order.
 * The date strings can include BCE dates, which are handled appropriately.
 *
 * @param {string} v1 - The first date string to compare.
 * @param {string} v2 - The second date string to compare.
 * @param {any} param1 - An additional parameter (not used in the comparison).
 * @param {any} param2 - An additional parameter (not used in the comparison).
 * @returns {number} - Returns -1 if v1 is earlier than v2, 1 if v1 is later than v2, or 0 if they are equal.
 */
export const dateSortComparator = (v1, v2, param1, param2) => {
    // A helper function to handle BCE and convert date to a sortable value
    const getSortableDateValue = (dateString) => {
    const era = dateString.includes('BCE') ? -1 : 1;
    dateString = dateString.replace(/\s*BCE$/, ''); // Removes ' BC' if present
    const dateParts = dateString.split('-').map(part => parseInt(part, 10));
    const [year, month = 1, day = 1] = dateParts; // Default to Jan 1st if not full date
    // Construct a new Date or a comparable value using era and date parts
    const dateValue = (era === -1 ? -1 : 1) * (year * 10000 + month * 100 + day);
    return dateValue;
    };

    const dateValue1 = getSortableDateValue(v1);
    const dateValue2 = getSortableDateValue(v2);
    return dateValue1 < dateValue2 ? -1 : (dateValue1 > dateValue2 ? 1 : 0);
};  


/**
 * Extracts a date from a given dating string based on the specified type.
 *
 * @param {string} dating - The string containing the date range.
 * @param {string} type - The position of the date to extract ('TPQ' for the first - post quem, or 'TAQ' for the second - ante quem).
 * @returns {string} - The extracted date formatted as a string, or an empty string if no date is found.
 */
  export const extractRangeDate = (dating, type, format) => {
    if (!dating) return '';
  
    let regex;
    if (type === 'TPQ') {
      regex = /\[(?:"?)(.*?)(?:"?)\s*,/;
    } else if (type === 'TAQ') {
      regex = /,\s*(?:"?)(.*?)(?:"?)\)/;
    }
  
    const matches = dating.match(regex);
    if (matches && matches[1]) {
      if (format === 'year') {
        return parseDateStringToYear(matches[1]);
      }
      return parseDateString(matches[1]);
    }
  
    return '';
  };
  
  /**
   * Extracts the date parts (era, year, month, day) from a given date string.
   *
   * @param {string} dateString - The date string to extract parts from. The string can include 'BCE' to indicate a negative era.
   * @returns {Object} An object containing the extracted date parts:
   *   - {number} era - The era of the date, 1 for CE (Common Era) and -1 for BCE (Before Common Era).
   *   - {number} year - The year part of the date.
   *   - {number} month - The month part of the date, defaults to 1 if not provided.
   *   - {number} day - The day part of the date, defaults to 1 if not provided.
   */
  const extractDateParts = (dateString) => { 
    let era = 1;

    if (dateString.includes('BC')) {
      era = -1;
      dateString = dateString.replace(/\s*BC$/, ''); // Removes ' BC' if present
    }
  
    const dateParts = dateString.split('-').map(part => parseInt(part, 10));
    const [year, month = 1, day = 1] = dateParts; // Default to Jan 1st if not full date
  
    return { era, year, month, day };
  };

  /**
   * Parses a date string and returns a Date object.
   *
   * @param {string} dateString - The date string to parse.
   * @returns {Date|null} - The parsed Date object, or null if the date string is invalid.
   */
  const parseDateString = (dateString) => {
    if (!dateString) return null;
    const dateParts = extractDateParts(dateString);
  
    // Construct a Date object using era and date parts
    const paddedYear = dateParts.year.toString().padStart(4, '0');
    const eraString = dateParts.era === -1 ? '-' : '';
    const date = new Date(`${eraString}00${paddedYear}-${dateParts.month}-${dateParts.day}`);
  
    return date;
  };

  /**
   * Parses a date string and returns an object containing integer and string representations of the year.
   *
   * @param {string} dateString - The date string to parse.
   * @returns {Object|null} An object containing the year as an integer (`yearInt`), 
   *                        the year as a string with notation (`yearStr`), 
   *                        and the notation (`notation`), or null if the input is falsy.
   * @property {number} yearInt - The year as an integer, with era taken into account.
   * @property {string} yearStr - The year as a string with notation (e.g., '2021 CE').
   * @property {string} notation - The notation indicating the era ('BCE' or 'CE').
   */
  const parseDateStringToYear = (dateString) => {
    if (!dateString) return null;
    const dateParts = extractDateParts(dateString);
    // Construct an object containing integer and string representations of the year
    const notation = dateParts.era === -1 ? 'BCE' : 'CE';
    const yearObject = {
      yearInt: dateParts.era * dateParts.year,
      yearStr: `${dateParts.year} ${notation}`, // e.g., '2021 CE'
      notation: notation
    }
    return yearObject;
  };

  /**
   * Capitalizes the first letter of a given string.
   *
   * @param {string} string - The string to be transformed.
   * @returns {string} The transformed string with the first letter capitalized.
   */
  export function capitalizeFirstLetter(string) {
    if (!string) return string; // Return the original string if it's empty
    return string.charAt(0).toUpperCase() + string.slice(1);
  }

  /**
   * Transforms the input string by capitalizing the first letter and removing all spaces.
   *
   * @param {string} string - The input string to be transformed.
   * @returns {string} - The transformed string with the first letter capitalized and spaces removed.
   */
  export function getAddressString(string) {
    if (!string) return string; // Return the original string if it's empty
    return capitalizeFirstLetter(string).replace(/\s+/g, ''); // Capitalize and remove spaces
  }

  /**
 * Maps a value or array of values to their corresponding labels based on a provided options array.
 *
 * @param {string|Array} values - The value or array of values to map.
 * @param {Array} options - The array of option objects containing value-label pairs.
 * @param {string} [valueKey="value"] - The key in the option objects to match against values.
 * @param {string} [labelKey="label"] - The key in the option objects to use as the label.
 * @returns {Array|null} An array of labels corresponding to the input values, or null if no matches.
 */
export function mapValuesToLabels(values, options, valueKey = "value", labelKey = "label") {
  if (!Array.isArray(options)) return null;
  const valueArr = Array.isArray(values) ? values : values ? [values] : [];
  const labels = valueArr
    .map(val => {
      const match = options.find(opt => opt[valueKey] === val);
      return match ? match[labelKey] : null;
    })
    .filter(label => label); // Remove nulls
  return labels.length > 0 ? labels : null;
}


/**
 * Builds links by prepending a prefix to each label in the input data,
 * and optianlly appending a suffix.
 *
 * @param {(string|string[])} inData - The input data, either a single string or an array of strings.
 * @param {string} prefix - The prefix to prepend to each label.
 * @param {string} [suffix] - An optional suffix to append to each label.
 * @returns {(string|string[])} - A single string if inData is a string, or an array of strings if inData is an array.
 */
export const linkBuilder = (inData, prefix, suffix) => {
  let link = ''
  Array.isArray(inData)
  ? link = inData.map(label => `${prefix}${label}${suffix || ''}`)
  : link = `${prefix}${inData}${suffix || ''}`
  return link;
};

/**
 * Sorts an array of strings in a case-insensitive and numeric-aware manner.
 *
 * If the input is not an array, it returns the input unchanged.
 *
 * @param {string[]} arr - The array of strings to sort.
 * @returns {string[]|any} A new sorted array of strings, or the original input if it is not an array.
 */
export const sortStringArray = (arr) =>
  Array.isArray(arr)
    ? [...arr].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    : arr;


/**
 * Removes leading spaces from a string, including both HTML-coded spaces
 * (e.g., &nbsp;, &#160;, &ensp;, &emsp;, &thinsp;) and Unicode whitespace
 * characters (including NBSP, thin spaces, ZWSP, BOM, etc.).
 *
 * @param {string} s - The input string to trim leading spaces from.
 * @returns {string} The string with leading spaces removed.
 */
export const trimLeadingSpaces = (s) => {
  if (!s) return s;
  // Remove leading HTML-coded spaces if present as literal text
  s = s.replace(/^((?:&nbsp;|&#160;|&ensp;|&emsp;|&thinsp;)+)+/gi, '');
  // Remove leading Unicode whitespace (incl. NBSP, thin spaces, ZWSP, BOM)
  return s.replace(/^[\s\u00A0\u1680\u180E\u2000-\u200A\u202F\u205F\u3000\u200B\uFEFF]+/, '');
};


// String-only date helpers (proleptic Gregorian, supports BC/AD via suffix and astronomical year math)

/**
 * Pads a given number with a leading zero if it is less than 10.
 *
 * @param {number|string} n - The number or string to pad.
 * @returns {string} The padded string representation of the input.
 */
function pad2(n) { return String(n).padStart(2, '0'); }
function pad4(n) { return String(n).padStart(4, '0'); }

/**
 * Parses a date string in "YYYY-MM-DD" format into an object with year, month, and day.
 *
 * @param {string} str - The date string to parse, formatted as "YYYY-MM-DD".
 * @returns {{ y: number, m: number, d: number }} An object containing the year (`y`), month (`m`), and day (`d`) as numbers.
 */
function parseYMD(str) {
  // str: "YYYY-MM-DD"
  const [y, m, d] = str.split('-').map(s => parseInt(s, 10));
  return { y, m, d };
}

/**
 * Returns the number of days in a given month for a specified year.
 *
 * @param {number} astroYear - The year to check (e.g., 2024).
 * @param {number} m - The month number (1 for January, 2 for February, ..., 12 for December).
 * @returns {number} The number of days in the specified month.
 */
function daysInMonth(astroYear, m) {
  const isLeap = (y) => (y % 400 === 0) || (y % 4 === 0 && y % 100 !== 0);
  const dim = [0,31,28,31,30,31,30,31,31,30,31,30,31];
  if (m === 2 && isLeap(astroYear)) return 29;
  return dim[m];
}

/**
 * Converts a year and era (AD/BC) to astronomical year numbering.
 *
 * Astronomical year numbering:
 * - AD years are unchanged.
 * - BC years: 1 BC becomes 0, 2 BC becomes -1, etc.
 *
 * @param {number} y - The year to convert.
 * @param {'AD'|'BC'} era - The era of the year ('AD' or 'BC').
 * @returns {number} The astronomical year.
 */
function toAstroYear(y, era) {
  // AD: y -> y; BC: 1 BC->0, 2 BC->-1, ...
  return era === 'AD' ? y : -(y - 1);
}

/**
 * Converts an astronomical year to a human-readable year and era (BC/AD).
 *
 * Astronomical years use 0 for 1 BC, -1 for 2 BC, etc.
 * This function returns an object with the year and the era ('BC' or 'AD').
 *
 * @param {number} astroY - The astronomical year to convert.
 * @returns {{ year: number, era: 'BC' | 'AD' }} An object containing the converted year and era.
 */
function fromAstroYear(astroY) {
  if (astroY <= 0) return { year: 1 - astroY, era: 'BC' };
  return { year: astroY, era: 'AD' };
}

/**
 * Adds or subtracts a number of days to a date string in the format 'YYYY-MM-DD', considering era and padding.
 *
 * @param {string} dateStr - The input date string in 'YYYY-MM-DD' format.
 * @param {string} era - The era associated with the date.
 * @param {number} delta - The number of days to add (positive) or subtract (negative).
 * @param {boolean} padding - Whether to pad the year to 4 digits.
 * @returns {{ date: string, era: string }} An object containing the new date string and its era.
 */
export function addDaysString(dateStr, era, delta, padding) {
  if (!dateStr) return { date: dateStr, era };
  let { y, m, d } = parseYMD(dateStr);
  let ay = toAstroYear(y, era);
  if (delta > 0) {
    for (let i = 0; i < delta; i++) {
      d += 1;
      const dim = daysInMonth(ay, m);
      if (d > dim) {
        d = 1; m += 1;
        if (m > 12) { m = 1; ay += 1; }
      }
    }
  } else if (delta < 0) {
    for (let i = 0; i < -delta; i++) {
      d -= 1;
      if (d < 1) {
        m -= 1;
        if (m < 1) { m = 12; ay -= 1; }
        d = daysInMonth(ay, m);
      }
    }
  }
  const { year, era: outEra } = fromAstroYear(ay);
  const out = `${padding ? pad4(year) : String(year)}-${pad2(m)}-${pad2(d)}`;
  return { date: out, era: outEra };
}