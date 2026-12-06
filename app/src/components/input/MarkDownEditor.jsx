import React, { useMemo, useState, useEffect } from 'react';
import SimpleMDEReact from "react-simplemde-editor";
import "easymde/dist/easymde.min.css";
import 'assets/css/easyMDE.css';
import { useEditMode } from '@/contexts/EditModeContext';
import { ViewMarkdown } from 'components/visualisations/ViewFields';


export const TextEditor = ({ id, label, currData, setCurrData }) => {
  const editMode = useEditMode();
  const [localValue, setLocalValue] = useState(currData ? currData[id] || '' : '');

  // Update local value when currData changes (e.g., from external updates)
  useEffect(() => {
    setLocalValue(currData ? currData[id] || '' : '');
  }, [currData?.[id], id]);

  const options = useMemo(() => ({
    toolbar: [
      "bold",
      "italic",
      "strikethrough",
      "heading",
      "|",
      "link",
      "unordered-list",
      "ordered-list",
      "quote",
      "table",
      "horizontal-rule",
      "|",
      "undo",
      "redo",
      "|",
      "preview",
      "fullscreen",
      "|",
      "guide"
    ],
    minHeight: "150px",
  }), []); // The empty dependency array means the options will only be created once on mount
  
  function onChange(value) {
    // Only update local state for immediate display
    setLocalValue(value);
  }

  function onBlur() {
    // Only update currData on blur to avoid heavy re-renders
    if (currData?.[id] !== localValue) {
      let updatedData = { ...currData, [id]: localValue };
      setCurrData(updatedData);
    }
  }

  if (!editMode || !setCurrData) {
    return <ViewMarkdown label={label} text={currData ? currData[id] : ''} />;
  }

  return (
    <SimpleMDEReact
      id={id}
      //label="Your label"
      value={localValue} 
      onChange={onChange}
      onBlur={onBlur}
      options={options}
      style={{
        width:"100%"
      }}
    />
  );
};

export const TextViewer = ({ id, text }) => {

  const options = useMemo(() => ({
    toolbar: false,
    status: false,
    minHeight: "150px",
  }), []); // The empty dependency array means the options will only be created once on mount

  const getInstance = instance => {
    // You can now store and manipulate the simplemde instance.
    instance.togglePreview();
  };

  return (
    <SimpleMDEReact
      getMdeInstance= { getInstance } // <-- set callback prop
      id={id}
      value={text}
      options={options}
      style={{width:"100%"}}
    />
  );
};
