import React, { useState } from 'react';

import { useStore } from '@/stores/store';
import useCrudActions from 'hooks/useCrudActions';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { LeftStack, RightStack, ScrollSheet } from 'components/layout/Sheets';
import { menuDefs } from 'components/layout/NavMenu';
import { SelectTable } from 'components/layout/Table';
import Orcid from 'components/sheets/mima/MimaOrcid';
import Audit from 'components/sheets/excavation/Audit';
import { ActorFields } from 'components/input/excavation/VocabFields';
import { standardColDef, colDef, boolColDef } from '@/helpers/renderers';

const apiTable = 'edit_actor';

const columns = [
  colDef.uuid,
  colDef.name,
  standardColDef('initials', 'Initials'),
  standardColDef('orcid', 'ORCID ID'),
  boolColDef('active', 'Active'),
];

const rightMenuItems = [
  { iconClass: 'fa fa-search fa-fw', scrollTarget: 'table', title: 'Search Actors' },
  { iconClass: 'fa fa-id-card fa-fw', scrollTarget: 'orcid', title: 'ORCID' },
  menuDefs.audit,
];

export const LeftActor = ({ NewComp }) => {
  console.log("Render LeftActor");
  const currData = useStore(state => state.currActor);
  const setCurrData = useStore(state => state.setCurrActor);
  const { canEdit } = useMenuAccess('vocabulary');

  useCrudActions({
    setSelectedRowData: setCurrData,
    selectedRowData: currData,
    viewTable: apiTable,
    editTable: canEdit ? apiTable : undefined
  });

  return (
    <LeftStack currData={currData} NewComp={NewComp}>
      <ActorFields
        currData={currData}
        setCurrData={canEdit ? setCurrData : undefined}
      />
    </LeftStack>
  );
};

export const RightActor = () => {
  console.log("Render RightActor");
  const currData = useStore(state => state.currActor);
  const setCurrData = useStore(state => state.setCurrActor);
  const [loading, setLoading] = useState(false);

  return (
    <RightStack currData={true} menuItems={rightMenuItems}>
      <ScrollSheet id="table">
        <SelectTable
          columns={columns}
          listTable={apiTable}
          loading={loading}
          setLoading={setLoading}
        />
      </ScrollSheet>
      <Orcid
        orcid={currData?.orcid}
        parent={'actor'}
      />
      <Audit
        currData={currData}
        setCurrData={setCurrData}
        parent={'actor'}
      />
    </RightStack>
  );
};
