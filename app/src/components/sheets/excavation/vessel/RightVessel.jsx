import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { RightStack, LazySheet } from 'components/layout/Sheets';
import Audit from 'components/sheets/excavation/Audit';
import VesselMembers from 'components/sheets/excavation/vessel/VesselMembers';
import { VesselPhotos } from 'components/sheets/excavation/Media';
import { useMenuAccess } from 'hooks/useMenuAccess';

/**
 * Right panel for a vessel: the linked sherds (members), vessel-level photos,
 * plus audit log. Vessels currently have no geometry of their own, so no map
 * sheet.
 */
const RightVessel = ({ currData }) => {
  const { canEdit } = useMenuAccess('vessel');
  const rightMenuItems = [
    menuDefs.members,
    menuDefs.images,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit}>
      <VesselMembers currData={currData} />
      <LazySheet id="images">
        <VesselPhotos parent={'vessel'} />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'vessel'} />
      </LazySheet>
    </RightStack>
  );
};

export default RightVessel;
