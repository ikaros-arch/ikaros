import React from 'react';
import { menuDefs } from 'components/layout/NavMenu';
import { RightStack, LazySheet } from 'components/layout/Sheets';
import ContextMap from 'components/sheets/excavation/map/ContextMap';
import CesiumMap from 'components/sheets/excavation/map/CesiumMap';
import { Threed } from 'components/sheets/mima/Mima3d';
import { FieldPhotos } from 'components/sheets/excavation/Media';
import { EditRelationships } from "components/sheets/excavation/Relationships";
import { EditASUs } from "components/sheets/excavation/context/ASUs";
import Audit from 'components/sheets/excavation/Audit';
import { BagList } from 'components/sheets/excavation/bag/BagList';
import FindList from 'components/sheets/excavation/find/FindList';
import SherdList from 'components/sheets/excavation/bag/SherdList';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { useStore } from '@/stores/store';
import { contextTypeHasAsus } from '@/helpers/asuParent';

const RightContext = ({ currData, setCurrData }) => {
  const { canEdit } = useMenuAccess('context', currData);
  // Cuts and structures have no ASUs, so no ASU sheet (see contextTypeHasAsus).
  const contextTypes = useStore(state => state.terms?.context_type);
  const hasAsus = contextTypeHasAsus(currData?.context_type, contextTypes);

  const rightMenuItems = [
    menuDefs.map,
    menuDefs.cesium3d,
    menuDefs.rel,
    ...(hasAsus ? [menuDefs.asu] : []),
    menuDefs.bags,
    menuDefs.finds,
    menuDefs.sherds,
    menuDefs.images,
    menuDefs.biblio,
    menuDefs.audit,
    menuDefs.threed,
  ];

  return (
    <RightStack currData={currData} menuItems={rightMenuItems} readOnly={!canEdit} >
      <ContextMap
        currData={currData}
        parent={'context'}
      />
      <LazySheet id="cesium3d">
        <CesiumMap
          currData={currData}
          parent={'context'}
        />
      </LazySheet>
      <LazySheet id="rel">
        <EditRelationships
          currData={currData}
          parent={'context'}
        />
      </LazySheet>
      {hasAsus && (
        <LazySheet id="asu">
          <EditASUs
            currData={currData}
            parent={'context'}
            readOnly={!canEdit}
          />
        </LazySheet>
      )}
      <LazySheet id="baglist">
        <BagList currData={currData} parent={'context'} />
      </LazySheet>
      <LazySheet id="findlist">
        <FindList currData={currData} parent={'context'} />
      </LazySheet>
      <LazySheet id="sherdlist">
        <SherdList currData={currData} parent={'context'} />
      </LazySheet>
      <LazySheet id="images">
        <FieldPhotos
          parent={'context'}
        />
      </LazySheet>
      <LazySheet id="audit">
        <Audit
          parent={'context'}
        />
      </LazySheet>
      <LazySheet id="threed">
        <Threed
          currData={currData}
          parent={'context'}
        />
      </LazySheet>
    </RightStack>
  );
};

export default React.memo(RightContext);