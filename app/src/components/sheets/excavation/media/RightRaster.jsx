import React from 'react';

import { menuDefs } from 'components/layout/NavMenu';
import { RightStack, LazySheet } from 'components/layout/Sheets';
import { useMenuAccess } from 'hooks/useMenuAccess';
import Audit from 'components/sheets/excavation/Audit';
import RasterMap from 'components/sheets/excavation/map/RasterMap';

/**
 * The right pane of a raster record (#70): the raster itself on a map, then
 * its audit trail. Until now the raster page borrowed the photo pane, whose
 * image viewer and photo map had nothing to show for a raster.
 */
const RightRaster = ({ currData }) => {
  const { canEdit } = useMenuAccess('media.raster');
  const rightMenuItems = [
    menuDefs.map,
    menuDefs.audit,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit}>
      <LazySheet id="map">
        <RasterMap uuid={currData?.uuid} canEdit={canEdit} />
      </LazySheet>
      <LazySheet id="audit">
        <Audit parent={'photo'} />
      </LazySheet>
    </RightStack>
  );
};

export default RightRaster;
