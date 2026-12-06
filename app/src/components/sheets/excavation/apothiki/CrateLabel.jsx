import React, { useMemo, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import PrintIcon from '@mui/icons-material/Print';
import { useStore } from '@/stores/store';
import { missingLabelFields } from 'helpers/label';
import { NATIVE_PRINT_TARGET, printLabel } from 'helpers/labelPrint';
import { crateLabelFields, sameLabel } from 'helpers/apothiki';
import { makeRequest } from 'services/query';
import { usePrinter } from 'hooks/usePrinter';
import LabelPreview from 'components/LabelPreview';
import PrinterPanel from 'components/PrinterPanel';
import { ScrollSheet } from 'components/layout/Sheets';

/**
 * The crate's label (#55, step 4; spec: wiki Excavation Procedures/Apothiki).
 * Same renderer, preview and print path as the bag labels: the preview is the
 * bitmap the printer gets, and ikaros-niim prints it.
 *
 * The preview follows the form as you type. Printing re-reads the saved crate
 * and refuses if its label would differ: a label for a title nobody saved
 * would disagree with the database for as long as it is stuck on the crate.
 */
const CrateLabel = ({ crate }) => {
  const projects = useStore((state) => state.projects) || [];
  const niimprintUrl = useStore((state) => state.env.niimprintUrl);
  const setSnackbarOpen = useStore((state) => state.setSnackbarOpen);
  const setSnackbarData = useStore((state) => state.setSnackbarData);
  const { native: isNative, printer } = usePrinter();
  const [isPrinting, setIsPrinting] = useState(false);

  const fields = useMemo(
    () => crateLabelFields(crate, projects),
    [crate?.uuid, crate?.identifier, crate?.title, crate?.project, crate?.year, projects],
  );
  const missing = missingLabelFields(fields);

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      const [saved] = await makeRequest('get', `edit_crate?uuid=eq.${crate.uuid}`, {}, {});
      if (!saved || !sameLabel(crateLabelFields(saved, projects), fields)) {
        throw new Error('The crate has unsaved changes that would be on the label. Save it first.');
      }
      const target = await printLabel(fields, {
        baseUrl: niimprintUrl,
        name: `Crate ${fields.itemNumber}`,
        native: isNative,
        printer,
      });
      setSnackbarData({
        actionType: 'save',
        messageType: 'success',
        messageText: target === NATIVE_PRINT_TARGET ? 'Label printed.' : 'Label sent to the printer app.',
      });
    } catch (error) {
      console.error('Error printing crate label:', error);
      setSnackbarData({ actionType: 'save', messageType: 'error', messageText: `Could not print label:\n\n${error.message}` });
    }
    setSnackbarOpen(true);
    setIsPrinting(false);
  };

  return (
    <ScrollSheet id="label" heading="Label">
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
        <LabelPreview fields={fields} />
        <Typography variant="caption" color="text.secondary">
          Prints the saved crate: save changes to the number, title, project or year first.
        </Typography>
        <PrinterPanel>
          <Button
            variant="outlined"
            startIcon={<PrintIcon />}
            onClick={handlePrint}
            disabled={isPrinting || missing.length > 0}
          >
            {isPrinting ? 'Printing…' : 'Print label'}
          </Button>
        </PrinterPanel>
      </Box>
    </ScrollSheet>
  );
};

export default CrateLabel;
