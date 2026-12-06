import React, { useEffect, useState, useMemo } from 'react';
import { Bibliography } from 'components/sheets/mima/MimaBibliography';
import { handleInputChange } from 'helpers/buttonActions';


export const BibliographyFields = ({ currData, setCurrData, parent, fieldName = 'bibliography' }) => {
  const currUUID = useMemo(() => currData?.uuid, [currData?.uuid]);
  const currBiblio = useMemo(() => currData?.[fieldName], [currData?.[fieldName]]);
  const [query, setQuery] = useState(null);

  useEffect(() => {
    switch (parent) {
      case 'context':
        setQuery(`edit_bibliography?context_uuid=eq.${currData?.uuid}`);
        break;
      case 'trench':
        setQuery(`edit_trench?uuid=eq.${currData?.uuid}`);
        break;
      case 'area':
        setQuery(`edit_area?uuid=eq.${currData?.uuid}`);
        break;
      case 'project':
        setQuery(`edit_project?uuid=eq.${currData?.uuid}`);
        break;
      case 'find':
        setQuery(`edit_find?uuid=eq.${currData?.uuid}`);
        break;
      case 'object':
        setQuery(`edit_object_parent?uuid=eq.${currData?.uuid}`);
        break;
      default:
        setQuery(`edit_bibliography?uuid=eq.${currData?.uuid}`);
    }
  }, [parent, currData]);

  const updateData = (bibliography) => {
    const newData = {
      target: {
        name: fieldName,
        value: bibliography
      }
    }
    handleInputChange(newData, currData, setCurrData);
  }

  return (
    <Bibliography
      currBiblio={currBiblio}
      currUUID={currUUID}
      updateParent={updateData}
      query={query}
      fieldName={fieldName}
    />
  );
};