import React, { useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import PrintIcon from '@mui/icons-material/Print';
import { useStore } from '@/stores/store';
import { labelFieldList, labelWarnings, missingLabelFields, recordLabelFields } from 'helpers/label';
import { NATIVE_PRINT_TARGET, printLabel } from 'helpers/labelPrint';
import { sameLabel } from 'helpers/apothiki';
import { makeRequest } from 'services/query';
import { usePrinter } from 'hooks/usePrinter';
import LabelPreview from 'components/LabelPreview';
import PrinterPanel from 'components/PrinterPanel';

/**
 * Reprint a bag's or find's label (#55), e.g. for a torn label or a bag
 * repacked into a new one. It uses the same fields as the label printed when
 * the record was created (recordLabelFields), and the same preview and print
 * path.
 *
 * Like the crate label, printing re-reads the saved record and refuses if the
 * label would differ from the preview. Otherwise a label could carry an edit
 * nobody saved.
 */
const ItemLabel = ({ currData, kind }) => {
  const trenches = useStore((state) => state.trenches);
  const areas = useStore((state) => state.areas);
  const ASUs = useStore((state) => state.ASUs);
  const terms = useStore((state) => state.terms);
  const actors = useStore((state) => state.actors);
  const niimprintUrl = useStore((state) => state.env.niimprintUrl);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const { native: isNative, printer } = usePrinter();
  const [isPrinting, setIsPrinting] = useState(false);

  const lookups = { trenches, areas, ASUs, terms, actors };
  const fields = useMemo(
    () => recordLabelFields(currData, kind, lookups),
    [currData, kind, trenches, areas, ASUs, terms, actors],
  );
  const missing = missingLabelFields(fields);
  const warnings = labelWarnings(fields);

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      const table = kind === 'find' ? 'edit_find' : 'edit_bag';
      const [saved] = await makeRequest('get', `${table}?uuid=eq.${currData.uuid}`, {}, {});
      if (!saved || !sameLabel(recordLabelFields(saved, kind, lookups), fields)) {
        throw new Error('The record has unsaved changes that would be on the label. Save it first.');
      }
      const target = await printLabel(fields, {
        baseUrl: niimprintUrl,
        name: `${fields.itemPrefix} ${fields.itemNumber}`,
        native: isNative,
        printer,
      });
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: target === NATIVE_PRINT_TARGET ? 'Label printed.' : 'Label sent to the printer app.',
      });
    } catch (error) {
      console.error('Error printing label:', error);
      setSnackbarData({ actionType: 'save', messageType: 'error', messageText: `Could not print label:\n\n${error.message}` });
    }
    setSnackbarOpen(true);
    setIsPrinting(false);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
      <LabelPreview fields={fields} />
      {missing.length > 0 && (
        <Typography variant="caption" color="error">
          Can't print: the label is missing the {labelFieldList(missing)}.
        </Typography>
      )}
      {missing.length === 0 && warnings.length > 0 && (
        <Typography variant="caption" color="warning.main">
          This record has no {labelFieldList(warnings)} (e.g. a surface find), so that part of the label is left blank.
        </Typography>
      )}
      <PrinterPanel>
        <Button
          variant="outlined"
          startIcon={<PrintIcon />}
          onClick={handlePrint}
          disabled={isPrinting || missing.length > 0 || !currData?.uuid}
        >
          {isPrinting ? 'Printing…' : 'Print new label'}
        </Button>
      </PrinterPanel>
    </Box>
  );
};

export default ItemLabel;
