import React, { useEffect } from 'react';
import { useParams, Navigate } from 'react-router-dom';

import { useStore } from '@/stores/store';
import { useLoadCurrData } from 'hooks/useDataLoader';
import SubClassPage from 'components/sheets/excavation/SubClassPage';
import { TermIcon, ChronologyIcon, ActorIcon } from 'components/LocalIcons';
import { LeftTerm, RightTerm } from 'components/sheets/excavation/vocabulary/Term';
import { LeftChronology, RightChronology } from 'components/sheets/excavation/vocabulary/Chronology';
import { LeftActor, RightActor } from 'components/sheets/excavation/vocabulary/Actor';
import { standardColDef, colDef, boolColDef } from '@/helpers/renderers';

const termColumns = [
  colDef.uuid,
  standardColDef('label', 'Name'),
  standardColDef('type', 'Type'),
  standardColDef('parent', 'Parent'),
];

const chronologyColumns = [
  colDef.uuid,
  standardColDef('period_name', 'Name'),
  standardColDef('period_abbrev', 'Abbreviation'),
  standardColDef('date_range', 'Date Range'),
  standardColDef('period_code', 'Period Code'),
  boolColDef('visible', 'Visible'),
];

const actorColumns = [
  colDef.uuid,
  colDef.name,
  standardColDef('initials', 'Initials'),
  standardColDef('orcid', 'ORCID ID'),
  boolColDef('active', 'Active'),
];

const vocabConfigs = [
  {
    type: 'Term',
    icon: TermIcon,
    apiTable: 'edit_term',
    listTable: 'list_term_table',
    listColumns: termColumns,
    leftComponent: LeftTerm,
    rightComponent: RightTerm,
    storeKey: 'currTerm',
    storeSetter: 'setCurrTerm',
  },
  {
    type: 'Chronology',
    icon: ChronologyIcon,
    apiTable: 'edit_chronology',
    listTable: 'edit_chronology',
    listColumns: chronologyColumns,
    leftComponent: LeftChronology,
    rightComponent: RightChronology,
    storeKey: 'currChronology',
    storeSetter: 'setCurrChronology',
  },
  {
    type: 'Actor',
    icon: ActorIcon,
    apiTable: 'edit_actor',
    listTable: 'edit_actor',
    listColumns: actorColumns,
    leftComponent: LeftActor,
    rightComponent: RightActor,
    storeKey: 'currActor',
    storeSetter: 'setCurrActor',
  },
];

const Vocabulary = () => {
  console.log("Render Vocabulary");
  const { type, id } = useParams();
  const setCurrUuid = useStore(state => state.setCurrUuid);

  const config = vocabConfigs.find(
    c => c.type.toLowerCase() === type?.toLowerCase()
  );

  // Type-aware store dispatch
  const currData = useStore(state => (config ? state[config.storeKey] : null));
  const setCurrData = useStore(state => (config ? state[config.storeSetter] : null));

  useEffect(() => {
    if (currData?.uuid) setCurrUuid(currData.uuid);
  }, [currData]);

  useLoadCurrData(
    type,
    id,
    config?.apiTable,
    currData,
    setCurrData
  );

  // No type selected → redirect to default (Term)
  if (!config) {
    return <Navigate to="/Vocabulary/Term" replace />;
  }

  return (
    <SubClassPage
      IconComponent={config.icon}
      title={config.type}
      type={config.type.toLowerCase()}
      LeftComponent={config.leftComponent}
      RightComponent={config.rightComponent}
      listTable={config.listTable}
      listColumns={config.listColumns}
      subCol={config.subCol}
      currData={currData}
      setCurrData={setCurrData}
    />
  );
};

export default Vocabulary;
