import React, { useState, useMemo } from 'react';
import { ViewTable } from 'components/layout/Table';
import { colDef } from '@/helpers/renderers';
import { useStore } from '@/stores/store';


const RecordsTable = ({ currData, parent }) => {
  console.log("Render RecordsTable")
  const [listTable, setListTable] = useState('v_all_data');
  const userRole = useStore(state => state.userRole);

  const listColumns = [
    colDef.uuid,
    colDef.link,
    colDef.id,
    colDef.entryName,
    colDef.placeName,
  ]
  if (userRole !== 'anonymous') {
    listColumns.push(colDef.completeBool);
  }

  const getTableBasedOnType = (type) => {
    if (type?.startsWith('doc_')) {
      return 'v_documentary?select=uuid,entry_id,sort_id:entry_id,entry_name,placename&order=entry_id.asc';
    } else if (type?.startsWith('arch_')) {
      return 'v_archaeological?select=uuid,entry_id,sort_id:entry_id,entry_name,placename&order=entry_id.asc';
    } else if (type?.startsWith('vis_')) {
      return 'v_visual?select=uuid,entry_id,sort_id:entry_id,entry_name,placename&order=entry_id.asc';
    } else if (type?.startsWith('place_')) {
      return 'v_place?select=uuid,entry_id:uuid,sort_id:name,entry_name:name,placename:name_modern&order=name.asc';
    }
    return 'v_all_data?select=uuid,entry_id,sort_id,entry_name,placename&order=left.asc,sort_id.asc';
  };

  const getQueryBasedOnType = (type, uuid) => {
    // Check if the term_type is a regular UUID or UUID[].
    const arrayTermTypes = ["keyword", "tag", "index_topic"]; 

    if(uuid){
      if(arrayTermTypes.includes(type)) {
        // For UUID arrays, use 'contains' operation rather than 'equals'.
        return `&${type}=cs.{"${uuid}"}`;
      } else {
        // For regular UUIDs, just append the term_type and uuid to the query string.
        return `&${type}=eq.${uuid}`;
      }
    } else {
      return '';
    }
  };

  useMemo(() => {
    const uuid = currData?.uuid;
    if (parent === 'term') {
      const termType = currData?.term_type;
      const table = getTableBasedOnType(termType);
      const query = getQueryBasedOnType(termType, uuid);
      setListTable(`${table}${query}`)
    } else if (parent === 'place') {
      setListTable(`v_all_data?place_uuid=eq.${uuid}&select=uuid,entry_id,sort_id,entry_name,placename&order=left.asc,sort_id.asc`)
    } else if (parent === 'actor') {
      setListTable(`v_all_data?updated_by=eq.${uuid}&select=uuid,entry_id,sort_id,entry_name,placename&order=left.asc,sort_id.asc`)
    } 
  }, [currData]);

  return (
    <ViewTable
      columns={listColumns}
      listTable={listTable}
    />
  );
};

export default RecordsTable;
