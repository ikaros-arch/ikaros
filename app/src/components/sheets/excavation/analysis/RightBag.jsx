import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { RightStack } from 'components/layout/Sheets';
import Audit from 'components/sheets/excavation/Audit';

const RightBag = ({ currData }) => {
  const rightMenuItems = [
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} >
      <Audit
        parent={'bag'}
      />
    </RightStack>
  );
};

export default RightBag;