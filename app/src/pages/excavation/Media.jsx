import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { isMobile } from 'react-device-detect';

import { useStore } from '@/stores/store';
import { useLoadCurrData } from 'hooks/useDataLoader';
import TableDrawer from 'components/layout/TableDrawer';

import { standardColDef, dateColDef, linkColDef, colDef, boolColDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { NavLeft, menuDefs } from 'components/layout/NavMenu';
import { PageContent, HalfPage, OverviewSheet, ScrollSheet, RightStack } from "components/layout/Sheets";
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import SubClassPage from 'components/sheets/excavation/SubClassPage';
import { LeftFieldPhoto, LeftFindPhoto, LeftBagPhoto, LeftVesselPhoto, RightPhoto } from '@/components/sheets/excavation/media/Photo';
import LeftRaster from '@/components/sheets/excavation/media/LeftRaster';
import RightRaster from '@/components/sheets/excavation/media/RightRaster';
import { LeftPhotogrammetry, RightPhotogrammetry } from '@/components/sheets/excavation/media/Photogrammetry';
import { MediaList } from 'components/sheets/excavation/media/MediaList';

import { MediaIcon } from 'components/LocalIcons';
import NewMenu from 'components/buttons/NewMenu';
import { useMenuAccess } from 'hooks/useMenuAccess';
import { makeRequest } from 'services/query';
import { isUUID } from 'helpers/validation';
import { findConfig } from 'helpers/recordRoutes';
import ComingLater from 'components/layout/ComingLater';


const typeCol = 'media_type';
const subCol = 'media_type_text';
const listTable = 'list_media_parent';
const apiTable = 'edit_media';

// Top-level list (list_media_parent) — keeps Type column
const listColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('media_type_text', 'Type'),
  dateColDef('recorded_at', 'Captured', 'dateTime'),
  standardColDef('status', 'Status')
];

// Subpage lists — no Type column, trench/area added per view
const fieldListColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('trench_text', 'Trench'),
  standardColDef('asu_text', 'ASU'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status'),
];

// Find + Bag photos — have trench, asu, context
const photoListColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('trench_text', 'Trench'),
  standardColDef('asu_text', 'ASU'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status'),
];

// Vessel photos — no asu/context in view
const vesselListColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('trench_text', 'Trench'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status'),
];

const spatialMediaListColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('area_text', 'Area'),
  standardColDef('trench_text', 'Trench'),
  dateColDef('recorded_at', 'Captured', 'dateTime'),
  standardColDef('status', 'Status'),
];

const photogrammetryListColumns = [
  colDef.uuid,
  standardColDef('identifier', 'Id'),
  standardColDef('title', 'Title'),
  standardColDef('area_text', 'Area'),
  standardColDef('trench_text', 'Trench'),
  dateColDef('recorded_at', 'Captured', 'dateTime'),
  boolColDef('is_complete', 'Complete'),
];

const mediaConfigs = [
  {
    type: 'field',
    title: 'Field Photos',
    icon: MediaIcon,
    apiTable: 'edit_photo_field',
    leftComponent: LeftFieldPhoto,
    rightComponent: RightPhoto,
    listTable: `list_photo_field`,
    listColumns: fieldListColumns,
  },
  {
    type: 'find',
    title: 'Find Photos',
    icon: MediaIcon,
    apiTable: 'edit_photo_find',
    leftComponent: LeftFindPhoto,
    rightComponent: RightPhoto,
    listTable: `list_photo_find`,
    listColumns: photoListColumns,
  },
  {
    type: 'bag',
    title: 'Bag Photos',
    icon: MediaIcon,
    apiTable: 'edit_photo_bag',
    leftComponent: LeftBagPhoto,
    rightComponent: RightPhoto,
    listTable: `list_photo_bag`,
    listColumns: photoListColumns,
  },
  {
    type: 'vessel',
    title: 'Vessel Photos',
    icon: MediaIcon,
    apiTable: 'edit_photo_vessel',
    leftComponent: LeftVesselPhoto,
    rightComponent: RightPhoto,
    listTable: `list_photo_vessel`,
    listColumns: vesselListColumns,
  },
  {
    type: 'raster',
    title: 'Raster',
    icon: MediaIcon,
    apiTable: 'edit_raster',
    leftComponent: LeftRaster,
    rightComponent: RightRaster,
    listTable: `list_raster`,
    listColumns: spatialMediaListColumns,
  },
  {
    type: 'photogrammetry',
    title: 'Photogrammetry',
    icon: MediaIcon,
    apiTable: 'edit_photogrammetry',
    leftComponent: LeftPhotogrammetry,
    rightComponent: RightPhotogrammetry,
    listTable: `list_photogrammetry`,
    listColumns: photogrammetryListColumns,
  },
  // In the menu, not built yet (#61): shows a "coming later" page rather
  // than letting the link fall through to the Media overview.
  {
    type: 'findphotogrammetry',
    title: 'Find Photogrammetry',
    icon: MediaIcon,
    comingLater: 'Find photogrammetry isn\u2019t being recorded yet. This page will be added when recording starts.',
  },
];

// Lookup used by NewMenu to map a media_type vocab term to the
// corresponding PostgREST edit table. Receives the whole term so we
// can match on text_value (preferred), label (fallback), or value
// (uuid) — many media_type terms in the seed data don't have
// text_value populated, so a label-based match keeps the dropdown
// working without requiring a vocab cleanup pass.
const mediaApiTableForType = (term) => {
  if (!term) return null;
  const candidates = [term.text_value, term.label, term.value]
    .filter(Boolean)
    .map((s) => String(s).toLowerCase());
  const cfg = mediaConfigs.find((c) => !c.comingLater
    && (candidates.includes(c.type) || candidates.includes(c.title.toLowerCase())),
  );
  return cfg?.apiTable || null;
};

const RightOverview = () => {

const currBag = useStore(state => state.currBag);
const rightMenuItems = [
  menuDefs.viewer,
  menuDefs.map,
  menuDefs.audit
];

  return (
    <RightStack
      menuItems={rightMenuItems}
      currData={true}
    >
      <RelatedContextMap currData={currBag} />
      <ScrollSheet id="threed">
      </ScrollSheet>
    </RightStack>
  );
};

const Media = () => {
  console.log("Render Media");

  let { type, id } = useParams(); // Grabs the uuid from the URL

  // currMedia, not currBag: with the bag store, a bag opened earlier became
  // "the current photo", and /Media/field tried to load the bag's uuid as a
  // photo — a not-found online, an endless spinner offline (2026-10-11).
  const currData = useStore(state => state.currMedia);
  const setCurrData = useStore(state => state.setCurrMedia);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const terms = useStore(state => state.terms);
  const [initialData, setInitialData] = useState({});
  // canCreate: offline, photos can still be added (Phase I.2 WP8).
  const { canCreate } = useMenuAccess('media');
  const navigate = useNavigate();

  // `/Media/<uuid>`: find which photo subtype it is and go to its page, as
  // Context.jsx does for contexts. list_media_parent has no subtype column,
  // so ask the four photo lists (mirrored, so this works offline too).
  useEffect(() => {
    if (!isUUID(type)) return undefined;
    let cancelled = false;
    (async () => {
      for (const sub of ['field', 'find', 'bag', 'vessel']) {
        try {
          // eslint-disable-next-line no-await-in-loop
          const rows = await makeRequest('get', `list_photo_${sub}?uuid=eq.${type}&select=uuid`, {}, { 'X-Skip-Scope': '1' });
          if (cancelled) return;
          if (rows?.length) { navigate(`/Media/${sub}/${type}`, { replace: true }); return; }
        } catch { /* try the next subtype */ }
      }
      if (!cancelled) navigate('/Media', { replace: true });
    })();
    return () => { cancelled = true; };
  }, [type]);

  const mediaConfig = findConfig(mediaConfigs, type);

  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData]);

  useLoadCurrData(
    type,
    id,
    mediaConfig?.apiTable || apiTable,
    currData,
    setCurrData
  );

  if (mediaConfig?.comingLater) {
    return (
      <ComingLater
        IconComponent={mediaConfig.icon}
        title={mediaConfig.title}
        message={mediaConfig.comingLater}
      />
    );
  }

  if (mediaConfig) {
    return (
      <SubClassPage
        IconComponent={mediaConfig.icon}
        title={mediaConfig.title}
        type={mediaConfig.type}
        LeftComponent={mediaConfig.leftComponent}
        RightComponent={mediaConfig.rightComponent}
        listTable={mediaConfig.listTable}
        listColumns={mediaConfig.listColumns || listColumns}
        subCol={subCol}
        currData={currData}
        setCurrData={setCurrData}
        NewComp={canCreate ? () =>
          <NewMenu
            initialData={initialData}
            setCurrData={setCurrData}
            currData={currData}
            apiTable={mediaConfig.apiTable}
            terms={terms[typeCol]}
            typeCol={typeCol}
            parent="media"
            apiTableForType={mediaApiTableForType}
          /> : undefined}
        ListComp={() =>
          <MediaList
            parent={mediaConfig.type}
            listTable={mediaConfig.listTable}
          />
        }
      />
    );
  }

  return (
    <>
      <PageHeader
        IconComponent={MediaIcon}
        title="Media"
      />
      <PageContent>
        <HalfPage>
          <OverviewSheet
            readOnly={!canCreate}
            NewComp={canCreate ? () =>
              <NewMenu
                initialData={initialData}
                setCurrData={setCurrData}
                currData={currData}
                apiTable={apiTable}
                terms={terms[typeCol]}
                typeCol={typeCol}
                parent="media"
                apiTableForType={mediaApiTableForType}
              /> : undefined}
          >
            <MediaList parent={'media'} listTable={listTable} />
            {isMobile &&
              <NavLeft menuItems={[menuDefs.table]} />
            }
          </OverviewSheet>
        </HalfPage>
        <HalfPage>
          <RightOverview />
        </HalfPage>
      </PageContent>
      <TableDrawer
        columns={listColumns}
        listTable={listTable}
        subCol={subCol}
      />
    </>
  );
};

export default Media;
