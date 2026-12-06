import React, { useEffect, useState } from 'react';
import { formatISO } from 'date-fns';

import { useStore } from '@/stores/store';
import { useDataLoader } from 'hooks/useDataLoader';
import { useTableSave } from '@/hooks/useTableSave';
import { EditTable } from 'components/layout/Table';
import { ScrollSheet } from 'components/layout/Sheets';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';

const CONFIDENCE_OPTIONS = [
  { value: 'certain',  label: 'Certain' },
  { value: 'possible', label: 'Possible' },
];

/**
 * Editable list of objects (sherds) linked to the current vessel.
 *
 * Reads enriched rows (bag identifier, sherd identifier, description) from
 * api.list_vessel_objects, but writes back to api.edit_object_vessel — the
 * underlying link table — so only confidence and note are mutable. Removing
 * a row deletes the link, not the sherd itself.
 */
export const VesselMembers = ({ currData }) => {
  const activeActor = useStore(state => state.activeActor);
  const { loadAllData } = useDataLoader();
  const handleSave = useTableSave();

  const [query, setQuery] = useState(null);
  const [members, setMembers] = useState([]);
  const [rowsForDeletion, setRowsForDeletion] = useState([]);
  const [rowsForUpdate, setRowsForUpdate] = useState([]);

  useEffect(() => {
    if (currData?.uuid) {
      setQuery(`list_vessel_objects?vessel=eq.${currData.uuid}`);
    } else {
      setQuery(null);
      setMembers([]);
    }
  }, [currData]);

  useEffect(() => {
    if (query) loadAllData(query, setMembers);
  }, [query]);

  // Project the (read-only-rich) list rows down to the link-table columns so
  // the upsert via edit_object_vessel only touches editable fields.
  useEffect(() => {
    if (members.length === 0) {
      setRowsForUpdate([]);
      return;
    }
    setRowsForUpdate(
      members.map(row => ({
        uuid: row.uuid,
        vessel: row.vessel || currData?.uuid,
        object: row.object,
        confidence: row.confidence || 'certain',
        note: row.note === '' ? null : row.note,
        updated_at: formatISO(new Date()),
        updated_by: activeActor?.uuid || null,
      }))
    );
  }, [members, currData, activeActor]);

  const columns = [
    colDef.uuid,
    // linkColDef appends `/<value>` to the base path, so `pathField` is left
    // null to avoid duplicating the uuid (e.g. /Analysis/Pottery/<uuid>/<uuid>).
    linkColDef('object', null, '/Analysis/Pottery'),
    standardColDef('bag_identifier', 'Bag', 2),
    standardColDef('object_identifier', 'Sherd #'),
    {
      field: 'confidence',
      headerName: 'Confidence',
      flex: 1,
      editable: true,
      type: 'singleSelect',
      valueOptions: CONFIDENCE_OPTIONS,
    },
    standardColDef('object_description', 'Description', 3),
    standardColDef('note', 'Note', 3, true),
  ];

  return (
    <ScrollSheet id="members" heading="Vessel members" scrollable>
      <EditTable
        columns={columns}
        rows={members}
        setRows={setMembers}
        setRowsForDeletion={setRowsForDeletion}
        hideAdd
        handleSave={() => handleSave({
          rowsForUpdate,
          setRowsForDeletion,
          rowsForDeletion,
          endpoint: 'edit_object_vessel',
        })}
      />
    </ScrollSheet>
  );
};

export default VesselMembers;
