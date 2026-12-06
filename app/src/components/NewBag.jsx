import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatISO } from 'date-fns';
import { v4 as uuidv4 } from 'uuid';
import Grid from '@mui/material/Grid';
import Button from '@mui/material/Button';
import PrintIcon from '@mui/icons-material/Print';
import { useStore } from '@/stores/store';
import { missingLabelFields, recordLabelFields } from 'helpers/label';
import { NATIVE_PRINT_TARGET, printLabel } from 'helpers/labelPrint';
import LabelPreview from 'components/LabelPreview';
import PrinterPanel from 'components/PrinterPanel';
import { usePrinter } from 'hooks/usePrinter';
import { makeRequest } from 'services/query';
import { scopeDefaults } from 'services/scopeFilter';
import { useExcavationData } from 'hooks/getData';

import AddGeomMap from 'components/sheets/excavation/map/AddGeomMap';
import FullScreenStepper from 'components/FullScreenStepper';
import { NewDataEntry } from 'components/layout/Sheets';

import { 
  handleInputChange,
} from 'helpers/buttonActions';
import {
  InputText,
  InputInteger,
  SingleSelect,
  InputDate,
} from 'components/input/InputFields';
import DuplicateWarning from 'components/input/DuplicateWarning';
import SurfaceFindSwitch from 'components/input/SurfaceFindSwitch';
import { missingNewRecordFields } from 'helpers/newRecord';

const NewBag = ({ parent, parentId, bagObject, noGeom, setModalOpen }) => {
  const [ASUlist, setASUlist] = useState([]);
  const [editTable, setEditTable] = useState('edit_bag');
  const [isMissingInput, setIsMissingInput] = useState(true);
  // A surface find has no context: an explicit choice, so a forgotten ASU
  // is still caught (helpers/newRecord.js).
  const [surfaceFind, setSurfaceFind] = useState(false);
  const toggleSurfaceFind = (on) => {
    setSurfaceFind(on);
    if (on) setFormData((prev) => ({ ...prev, asu: null }));
  };
  const [isPrinting, setIsPrinting] = useState(false);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const niimprintUrl = useStore(state => state.env.niimprintUrl);
  // In the native app the label prints in-process over BLE; elsewhere it is
  // handed to the companion. `printer` is null outside the app.
  const { native: isNative, printer } = usePrinter();
  const ASUs = useStore(state => state.ASUs);
  const trenches = useStore(state => state.trenches);
  const areas = useStore(state => state.areas);
  const terms = useStore(state => state.terms);
  const actors = useStore(state => state.actors);
  const activeActor = useStore(state => state.activeActor);
  // Re-fetch the global excavation cache after save so the new bag
  // appears in dropdowns on other Add flows immediately.
  const refreshExcavationData = useExcavationData();  const navigate = useNavigate();


  const [formData, setFormData] = useState(() => {
    // Prefill trench from the active Data scope when it picks out
    // exactly one trench, so users don't have to repick it on every
    // new bag.
    const sd = scopeDefaults();
    const base = {
      uuid: uuidv4(),
      bag_category: null,
      trench: sd.trench || null,
      asu: null,
      identifier: null,
      date_collected: formatISO(new Date(), { representation: 'date' }),
      created_by: activeActor?.uuid || null,
    };
    // If bagObject is supplied, merge/overwrite/add its keys
    return bagObject ? { ...base, ...bagObject } : base;
  });

  useEffect(() => {
    // Check if all required fields are filled
    setIsMissingInput(missingNewRecordFields(formData, 'bag_category', { surfaceFind }).length > 0);
    console.log('New Form Data:', formData);
  }, [formData, surfaceFind]);

  // activeActor may load asynchronously after this form mounts — backfill
  // created_by once it becomes available so the field doesn't stay blank.
  useEffect(() => {
    if (activeActor?.uuid && !formData.created_by) {
      setFormData(prev => ({ ...prev, created_by: activeActor.uuid }));
    }
  }, [activeActor, formData.created_by]);

  // Update editTable whenever formData.bag_category changes
  useEffect(() => {
    // get terms.bag_category.label where terms.bag_category.value === formData.bag_category
    const selectedType = terms.bag_category.find(type => type.value === formData.bag_category);
    if (selectedType) {
      setEditTable(`edit_bag_${selectedType.text_value}`);
    }
  }, [formData.bag_category]);


  // Update ASUlist whenever formData.trench or ASUs changes
  useEffect(() => {
    if (formData.trench) {
      setASUlist(ASUs.filter(asu => asu.trench === formData.trench));
    } else {
      setASUlist(ASUs); // Include all ASUs if no trench is selected
    }
  }, [formData.trench, ASUs]);

//  useEffect(() => {
//    console.log('ASUlist:', ASUlist);
//    console.log('ASUs:', ASUs);
//  }, [ASUlist]);


  const handleSave = async () => {
    console.log('Saving Bag');
    let newUuid = null;
    try {
      const newData = {...formData, updated_at: formatISO(new Date()), updated_by: activeActor?.uuid || null};
      const updatedRow = await makeRequest(
        'POST',
        editTable,
        newData,
        { Prefer: "return=representation" }
      );
      console.log('Data saved: ', updatedRow);
      newUuid = updatedRow[0].uuid;
      setSnackbarData ({
        "actionType": "save",
        "messageType": "success",
        // A bag saved offline comes back as a provisional row (Phase I.2).
        "messageText": updatedRow[0]?._pending
          ? "Bag saved on this device. It will be sent when you're back online."
          : "Bag added."
      });
    } catch (error) {
      console.log('Error saving data: ', error);
      setSnackbarData ({
        "actionType": "save",
        "messageType": "error",
        "messageText": "Save failed: \n\n" + error.message + " \n " + error.response?.data.message
      });
    }
    setSnackbarOpen(true)
    if (setModalOpen) {
      setModalOpen(false);
    } else if (!parent) {
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      navigate(`/`);
    } else if (newUuid) {
      try { await refreshExcavationData({ live: true }); } catch (e) { console.warn('refresh failed', e); }
      // Navigate to the new find page
      navigate(`/${parent}/${newUuid}`);
    } else {
      navigate(`/${parent}`);
    }
  };

  const handleCancel = () => {
    if (setModalOpen) {
      setModalOpen(false);
    } else {
      // Back to the field-entry home menu rather than wherever the user
      // happened to be before opening the Add flow.
      navigate('/');
    }
  };

  // One resolved set of label fields, used by BOTH the on-screen preview and
  // the printed label, so the two can't drift apart. Plain strings: the printer
  // path renders them to a canvas, and helpers/label.js owns the layout.
  const labelFields = useMemo(
    () => recordLabelFields(formData, 'bag', { trenches, areas, ASUs, terms, actors }),
    [formData, trenches, areas, ASUs, terms, actors],
  );

  const handlePrintLabel = async () => {
    setIsPrinting(true);
    try {
      const target = await printLabel(labelFields, {
        baseUrl: niimprintUrl,
        name: `${labelFields.itemPrefix} ${labelFields.itemNumber}`,
        native: isNative,
        printer,
      });
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: target === NATIVE_PRINT_TARGET ? 'Label printed.' : 'Label sent to the printer app.',
      });
    } catch (error) {
      console.log('Error printing label: ', error);
      setSnackbarData({
        actionType: 'save',
        messageType: 'error',
        messageText: 'Could not print label: \n\n' + error.message,
      });
    }
    setSnackbarOpen(true);
    setIsPrinting(false);
  };

  /** Print is offered only when the label would actually come out complete. */
  const PrintLabelButton = () => (
    <Button
      variant="outlined"
      startIcon={<PrintIcon />}
      onClick={handlePrintLabel}
      disabled={isPrinting || missingLabelFields(labelFields).length > 0}
    >
      {isPrinting ? 'Printing…' : 'Print label'}
    </Button>
  );

  const steps = [
    {
      label: 'Bag Information',
      content: () => (
        <Grid container spacing={1} sx={{
          padding: 1
        }}>
          <NewDataEntry heading="Bag Information">
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="bag_category"
                label="Category"
                currData={formData}
                setCurrData={setFormData}
                options={terms.bag_category}
                optionLabel="label"
                optionValue="value"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="trench"
                label="Trench"
                currData={formData}
                setCurrData={setFormData}
                options={trenches}
                optionLabel="title"
                optionValue="uuid"
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SurfaceFindSwitch checked={surfaceFind} onChange={toggleSurfaceFind} />
            </Grid>
            {!surfaceFind && (
              <Grid size={{ xs: 12 }}>
                <SingleSelect
                  name="asu"
                  label="Context - ASU"
                  currData={formData}
                  setCurrData={setFormData}
                  options={ASUlist}
                  optionLabel="label"
                  optionValue="value"
                />
              </Grid>
            )}
            <Grid size={{ xs: 12 }}>
              <InputText
                name="identifier"
                label="Bag number"
                value={formData.identifier}
                onBlur={(data) => handleInputChange(data, formData, setFormData)}
                toolTip='Bag number: alphanumeric identifier (letters and/or digits).'
              />
              <DuplicateWarning kind="bag" record={formData} />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="bag_origin"
                label="Bag origin"
                currData={formData}
                setCurrData={setFormData}
                options={terms.bag_origin}
                optionLabel="label"
                optionValue="value"
                toolTip='How were the bag contents retrieved?'
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <InputDate
                label="Date Collected"
                name="date_collected"
                currData={formData}
                setCurrData={setFormData}
                toolTip='Date collected: the date when the bag was collected.'
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <SingleSelect
                name="created_by"
                label="Created by"
                currData={formData}
                setCurrData={setFormData}
                options={actors}
                optionLabel="name"
                optionValue="uuid"
              />
            </Grid>
          </NewDataEntry>
          <NewDataEntry heading="Label Preview">
            <Grid size={{ xs: 12 }} sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }} >
              <LabelPreview fields={labelFields} isMissingInput={isMissingInput} />
              <PrinterPanel>
                <PrintLabelButton />
              </PrinterPanel>
            </Grid>
          </NewDataEntry>
        </Grid>
      ),
    },
    ...(!noGeom
      ? [
          {
            label: 'Location',
            content: () => (
              <AddGeomMap
                currData={formData}
                setCurrData={setFormData}
                geomType="Point"
                mapName="new_bag_map"
              />
            ),
            isNextDisabled: () => isMissingInput, // Disable Save if date is not filled
          },
        ]
      : []),
  ];

  return (
    <FullScreenStepper
      steps={steps}
      parent={parent}
      parentId={parentId}
      onSave={handleSave}
      onCancel={handleCancel}
    />
  );
};

export default NewBag;