import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isMobile } from 'react-device-detect';

import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { findConfig } from 'helpers/recordRoutes';
import { useTypeRedirect } from 'hooks/useTypeRedirect';
import { useDataLoader, useLoadCurrData } from 'hooks/useDataLoader';
import TableDrawer from 'components/layout/TableDrawer';

import { standardColDef, dateColDef, linkColDef, colDef, boolColDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { NavLeft, menuDefs } from 'components/layout/NavMenu';
import { PageContent, HalfPage, OverviewSheet, ScrollSheet, RightStack } from "components/layout/Sheets";
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import SubClassPage from 'components/sheets/excavation/SubClassPage';
import LeftPottery, { RightPottery } from '@/components/sheets/excavation/analysis/LeftPottery';
import { LeftObsidian, RightObsidian } from '@/components/sheets/excavation/analysis/Obsidian';
import LeftAnimalBone from '@/components/sheets/excavation/analysis/LeftAnimalBone';
import LeftHumanBone, { RightHumanBone } from '@/components/sheets/excavation/analysis/LeftHumanBone';
import LeftFish from '@/components/sheets/excavation/analysis/LeftFish';
import LeftShell, { RightShell } from '@/components/sheets/excavation/analysis/LeftShell';
import LeftFlotation from '@/components/sheets/excavation/analysis/LeftFlotation';
import LeftSeed from '@/components/sheets/excavation/analysis/LeftSeed';
import LeftCharcoal from '@/components/sheets/excavation/analysis/LeftCharcoal';
import LeftMicromorphology from '@/components/sheets/excavation/analysis/LeftMicromorphology';
import LeftResidue from '@/components/sheets/excavation/analysis/LeftResidue';
import LeftRadiocarbon from '@/components/sheets/excavation/analysis/LeftRadiocarbon';
import LeftPhytolith from '@/components/sheets/excavation/analysis/LeftPhytolith';
import LeftSoilChemistry from '@/components/sheets/excavation/analysis/LeftSoilChemistry';
import LeftMetal from '@/components/sheets/excavation/analysis/LeftMetal';
import RightBag from 'components/sheets/excavation/analysis/RightBag';
import { ObjectList } from 'components/sheets/excavation/analysis/ObjectList';

import {
  AnalysisIcon,
  PotteryIcon,
  ObsidianIcon,
  AnimalBoneIcon,
  HumanBoneIcon,
  FishIcon,
  ShellIcon,
  FlotationIcon,
  SeedIcon,
  CharcoalIcon,
  MicromorphologyIcon,
  ResidueIcon,
  RadiocarbonIcon,
  PhytolithIcon,
  SoilChemistryIcon,
  MetalIcon
 } from 'components/LocalIcons';
import NewMenu from 'components/buttons/NewMenu';
import { useMenuAccess } from 'hooks/useMenuAccess';

//const typeCol = 'object_category_uuid';
const subCol = 'object_category';
const listTable = 'list_objects';
const apiTable = 'edit_object';
const termtype = 'bag_category';

const listColumns = [
  colDef.uuid,
  standardColDef('trench', 'Trench', 2),
  standardColDef('identifier', 'Id'),
  standardColDef('object_category', 'Category', 2),
  standardColDef('context', 'Context', 2),
  standardColDef('bag', 'Bag', 2),
  standardColDef('phase', 'Phase', 2),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status')
];

const potteryListColumns = [
  colDef.uuid,
  standardColDef('trench', 'Trench', 2),
  standardColDef('bag', 'Bag', 2),
  standardColDef('fabric', 'Fabric', 2),
  standardColDef('shape', 'Shape', 2),
  dateColDef('created_at', 'Created', 'dateTime'),
];

const obsidianListColumns = [
  colDef.uuid,
  standardColDef('trench', 'Trench', 2),
  standardColDef('bag', 'Bag or SF', 2),
  boolColDef('special_find', 'SF'),
  standardColDef('obsidian_blank', 'Blank', 2),
  standardColDef('obsidian_raw_material', 'Raw Material', 2),
  boolColDef('obsidian_retouch', 'Retouch'),
  boolColDef('obsidian_use', 'Use wear'),
  dateColDef('created_at', 'Created', 'dateTime'),
];

const shellListColumns = [
  colDef.uuid,
  standardColDef('trench', 'Trench', 2),
  standardColDef('bag', 'Bag or SF', 2),
  standardColDef('family', 'Family', 2),
  standardColDef('species', 'Species', 2),
  standardColDef('anatomical_id', 'Anatomical ID', 2),
  standardColDef('valve', 'Valve', 1),
  standardColDef('size_class', 'Size', 1),
  standardColDef('state', 'State', 1),
  dateColDef('created_at', 'Created', 'dateTime'),
];

const metalListColumns = [
  colDef.uuid,
  standardColDef('trench', 'Trench', 2),
  standardColDef('bag', 'Bag or SF', 2),
  standardColDef('metal_type', 'Type', 2),
  standardColDef('metal_phase', 'Phase', 1),
  standardColDef('metal_process', 'Process', 2),
  dateColDef('created_at', 'Created', 'dateTime'),
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid', 'object_category'),
  standardColDef('trench', 'Trench', 2),  
  standardColDef('identifier', 'Id'),
  standardColDef('bag_category', 'Category', 2),
  standardColDef('context', 'Context', 2),
  standardColDef('phase', 'Phase', 2),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status')
];

const objectConfigs = [
  {
    type: 'Pottery',
    icon: PotteryIcon,
    apiTable: 'edit_object_pottery',
    leftComponent: LeftPottery,
    rightComponent: RightPottery,
    query: '?object_category=ilike.Pottery',
    listColumns: potteryListColumns,
    listTable: 'list_object_pottery',
  },
  {
    type: 'Obsidian',
    icon: ObsidianIcon,
    apiTable: 'edit_object_obsidian',
    leftComponent: LeftObsidian,
    rightComponent: RightObsidian,
    query: '?object_category=ilike.Obsidian',
    listColumns: obsidianListColumns,
    listTable: 'list_object_obsidian',
  },
  {
    type: 'Animal Bone',
    icon: AnimalBoneIcon,
    apiTable: 'edit_object_bone_animal',
    leftComponent: LeftAnimalBone,
    query: '?object_category=ilike.Animal%20Bone',
  },
  {
    type: 'Human Bone',
    icon: HumanBoneIcon,
    apiTable: 'edit_object_bone_human',
    leftComponent: LeftHumanBone,
    rightComponent: RightHumanBone,
    query: '?object_category=ilike.Human%20Bone',
  },
  {
    type: 'Fish',
    icon: FishIcon,
    apiTable: 'edit_object_fish',
    leftComponent: LeftFish,
    query: '?object_category=ilike.Fish',
  },
  {
    type: 'Shell',
    icon: ShellIcon,
    apiTable: 'edit_object_shell',
    leftComponent: LeftShell,
    rightComponent: RightShell,
    query: '?object_category=ilike.Shell',
    listColumns: shellListColumns,
    listTable: 'list_object_shell',
  },
  {
    type: 'Flotation',
    icon: FlotationIcon,
    apiTable: 'edit_object_flotation',
    leftComponent: LeftFlotation,
    query: '?object_category=ilike.Flotation',
  },
  {
    type: 'Seed',
    icon: SeedIcon,
    apiTable: 'edit_object_seeds',
    leftComponent: LeftSeed,
    query: '?object_category=ilike.Seed',
  },
  { 
    type: 'Charcoal',
    icon: CharcoalIcon,
    apiTable: 'edit_object_charcoal',
    leftComponent: LeftCharcoal,
    query: '?object_category=ilike.Charcoal',
  },
  {
    type: 'Micromorphology',
    icon: MicromorphologyIcon,
    apiTable: 'edit_object_micromorphology',
    leftComponent: LeftMicromorphology,
    query: '?object_category=ilike.Micromorphology',
  },
  {
    type: 'Residue',
    icon: ResidueIcon,
    apiTable: 'edit_object_residue',
    leftComponent: LeftResidue,
    query: '?object_category=ilike.Residue',
  },
  {
    type: 'Radiocarbon',
    icon: RadiocarbonIcon,
    apiTable: 'edit_object_radiocarbon',
    leftComponent: LeftRadiocarbon,
    query: '?object_category=ilike.Radiocarbon',
  },
  {
    type: 'Phytolith',
    icon: PhytolithIcon,
    apiTable: 'edit_object_phytolith',
    leftComponent: LeftPhytolith,
    query: '?object_category=ilike.Phytolith',
  },
  {
    type: 'Soil Chemistry',
    icon: SoilChemistryIcon,
    apiTable: 'edit_object_soil_chemistry',
    leftComponent: LeftSoilChemistry,
    query: '?object_category=ilike.Soil%20Chemistry',
  },
  {
    type: 'Metal',
    icon: MetalIcon,
    apiTable: 'edit_object_metal',
    leftComponent: LeftMetal,
    query: '?object_category=ilike.Metal',
    listColumns: metalListColumns,
    listTable: 'list_object_metal',
  }
];

const RightOverview = () => {
  const currBag = useStore(state => state.currBag);

  const rightMenuItems = [
    menuDefs.map,
    menuDefs.threed,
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


/**
 * The category label of an object, for the `/Analysis/<uuid>` redirect.
 * list_objects is not mirrored offline, so offline this finds nothing and
 * the page shows its list.
 */
const lookupObjectCategory = async (uuid) => {
  const rows = await makeRequest(
    'get', `${listTable}?uuid=eq.${uuid}&select=${subCol}`, {}, { 'X-Skip-Scope': '1' },
  );
  if (!rows?.length) return undefined;
  return { category: rows[0][subCol] };
};

const Analysis = () => {
  let { type, id } = useParams(); // Grabs the uuid from the URL
  console.log("Render Analysis")
  const currData = useStore(state => state.currBag);
  const setCurrData = useStore(state => state.setCurrBag);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const setBags = useStore(state => state.setBags);
  const terms = useStore(state => state.terms);
  const [initialData, setInitialData] = useState({});
  const { canEdit } = useMenuAccess('analysis');

  // `/Analysis/<uuid>`: open the object under its category. An object
  // with no category has no analysis page yet, so it shows the list and
  // says why rather than landing there silently (#60).
  useTypeRedirect({
    type,
    page: 'Analysis',
    lookup: lookupObjectCategory,
    configs: objectConfigs,
    onNotFound: () => {
      setCurrData(null);
      const { setTableOpen, setSnackbarData, setSnackbarOpen } = useStore.getState();
      setTableOpen(true);
      setSnackbarData({
        actionType: 'load',
        messageType: 'warning',
        messageText: 'This object has no category, so it has no analysis page to open.',
      });
      setSnackbarOpen(true);
    },
  });

  const objectConfig = findConfig(objectConfigs, type);

  const { loadAllData } = useDataLoader();

  useEffect(() => {
    if (objectConfig) {
      loadAllData(
        `list_bags_lookup${objectConfig.query}`,
        setBags
      );
    }
  }, [objectConfig]);

  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData]);

  useLoadCurrData(
    type,
    id,
    objectConfig ? objectConfig.apiTable : apiTable,
    currData,
    setCurrData
  );

const DEFAULT_SORT = [{ field: 'created_at', sort: 'desc' }];

  if (objectConfig) {
    return (
      <SubClassPage
        IconComponent={objectConfig.icon}
        title={objectConfig.type}
        LeftComponent={objectConfig.leftComponent}
        RightComponent={objectConfig.rightComponent || RightBag}
        listTable={objectConfig.listTable || `${listTable}${objectConfig.query}`}
        listColumns={objectConfig.listColumns || listColumns}
        subCol={subCol}
        currData={currData}
        setCurrData={setCurrData}
        paginated
        paginatedProps={{ initialSort: DEFAULT_SORT }}
        NewComp={canEdit ? () =>
          <NewMenu
            initialData={initialData}
            setInitialData={setInitialData}
            setCurrData={setCurrData}
            currData={currData}
            apiTable={objectConfig.apiTable}
            terms={terms[termtype]}
            typeCol={subCol}
            parent="object"
          /> : undefined}
      />
    );
  }

  return (
    <>
      <PageHeader
        IconComponent={AnalysisIcon}
        title="Data Analysis"
      />
      <PageContent>
        <HalfPage>
          <OverviewSheet
            NewComp={canEdit ? () =>
              <NewMenu
                initialData={initialData}
                setInitialData={setInitialData}
                setCurrData={setCurrData}
                currData={currData}
                apiTable={apiTable}
                terms={terms[termtype]}
                typeCol={subCol}
                parent="object"
              /> : undefined}
          >
            <ObjectList parent={'object'} />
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
        paginated
        paginatedProps={{ initialSort: DEFAULT_SORT }}
      />
    </>
  );
};

export default Analysis;
