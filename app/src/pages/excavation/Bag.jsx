import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { isMobile } from 'react-device-detect';

import { useStore } from '@/stores/store';
import { useLoadCurrData } from 'hooks/useDataLoader';
import TableDrawer from 'components/layout/TableDrawer';
import { ViewTable } from 'components/layout/Table';

import { standardColDef, dateColDef, linkColDef, colDef } from '@/helpers/renderers';
import PageHeader from 'components/layout/PageHeader';
import { NavLeft, menuDefs } from 'components/layout/NavMenu';
import { PageContent, HalfPage, OverviewSheet, ScrollSheet, RightStack } from "components/layout/Sheets";
import RelatedContextMap from 'components/sheets/excavation/map/RelatedContextMap';
import SubClassPage from 'components/sheets/excavation/SubClassPage';
import LeftPottery from '@/components/sheets/excavation/bag/LeftPottery';
import { LeftObsidian, RightObsidian } from '@/components/sheets/excavation/bag/Obsidian';
import LeftAnimalBone from '@/components/sheets/excavation/bag/LeftAnimalBone';
import { LeftHumanBone, RightHumanBone } from '@/components/sheets/excavation/bag/HumanBone';
import LeftFish from '@/components/sheets/excavation/bag/LeftFish';
import { LeftShell, RightShell } from '@/components/sheets/excavation/bag/Shell';
import { LeftFlotation, RightFlotation } from '@/components/sheets/excavation/bag/Flotation';
import LeftSeed from '@/components/sheets/excavation/bag/LeftSeed';
import LeftCharcoal from '@/components/sheets/excavation/bag/LeftCharcoal';
import LeftMicromorphology from '@/components/sheets/excavation/bag/LeftMicromorphology';
import LeftResidue from '@/components/sheets/excavation/bag/LeftResidue';
import LeftRadiocarbon from '@/components/sheets/excavation/bag/LeftRadiocarbon';
import LeftPhytolith from '@/components/sheets/excavation/bag/LeftPhytolith';
import LeftSoilChemistry from '@/components/sheets/excavation/bag/LeftSoilChemistry';
import LeftMetal from '@/components/sheets/excavation/bag/LeftMetal';
import RightBag from 'components/sheets/excavation/bag/RightBag';
import LeftBag from 'components/sheets/excavation/bag/LeftBag';
import { BagList } from 'components/sheets/excavation/bag/BagList';

import {
  BagIcon,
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
import { makeRequest } from 'services/query';
import { findConfig, termLabel } from 'helpers/recordRoutes';
import { useTypeRedirect } from 'hooks/useTypeRedirect';
import { useMenuAccess } from 'hooks/useMenuAccess';

const typeCol = 'bag_category';
const subCol = 'bag_category_text';
const listTable = 'list_bags';
const apiTable = 'edit_bag';
const DEFAULT_SORT = [{ field: 'created_at', sort: 'desc' }];

const listColumns = [
  colDef.uuid,
  standardColDef('trench_text', 'Trench', 2),
  standardColDef('identifier', 'Id'),
  standardColDef('bag_category_text', 'Category', 2),
  standardColDef('bag_origin_text', 'Origin', 2),
  standardColDef('context_text', 'Context', 2),
  standardColDef('phase_text', 'Phase', 2),
  dateColDef('date_collected', 'Collected'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status')
];

const overviewColumns = [
  colDef.uuid,
  linkColDef('uuid', 'bag_category_text'),
  standardColDef('trench_text', 'Trench', 2),  
  standardColDef('identifier', 'Id'),
  standardColDef('bag_category_text', 'Category', 2),
  standardColDef('bag_origin_text', 'Origin', 2),
  standardColDef('context_text', 'Context', 2),
  standardColDef('phase_text', 'Phase', 2),
  dateColDef('date_collected', 'Collected'),
  dateColDef('created_at', 'Created', 'dateTime'),
  standardColDef('status', 'Status')
];

const bagConfigs = [
  {
    type: 'Pottery',
    icon: PotteryIcon,
    apiTable: 'edit_bag_pottery',
    leftComponent: LeftPottery,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Pottery`
  },
  {
    type: 'Obsidian',
    icon: ObsidianIcon,
    apiTable: 'edit_bag_obsidian',
    leftComponent: LeftObsidian,
    rightComponent: RightObsidian,
    listTable: `${listTable}?bag_category_text=ilike.Obsidian`
  },
  {
    type: 'Animal Bone',
    icon: AnimalBoneIcon,
    apiTable: 'edit_bag_bone_animal',
    leftComponent: LeftAnimalBone,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Animal%20Bone`
  },
  {
    type: 'Human Bone',
    icon: HumanBoneIcon,
    apiTable: 'edit_bag_bone_human',
    leftComponent: LeftHumanBone,
    rightComponent: RightHumanBone,
    listTable: `${listTable}?bag_category_text=ilike.Human%20Bone`
  },
  {
    type: 'Fish',
    icon: FishIcon,
    apiTable: 'edit_bag_fish',
    leftComponent: LeftFish,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Fish`
  },
  {
    type: 'Shell',
    icon: ShellIcon,
    apiTable: 'edit_bag_shell',
    leftComponent: LeftShell,
    rightComponent: RightShell,
    listTable: `${listTable}?bag_category_text=ilike.Shell`
  },
  {
    type: 'Flotation',
    icon: FlotationIcon,
    apiTable: 'edit_bag_flotation',
    leftComponent: LeftFlotation,
    rightComponent: RightFlotation,
    listTable: `${listTable}?bag_category_text=ilike.Flotation`
  },
  {
    type: 'Seed',
    icon: SeedIcon,
    apiTable: 'edit_bag_seeds',
    leftComponent: LeftSeed,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Seed`
  },
  { 
    type: 'Charcoal',
    icon: CharcoalIcon,
    apiTable: 'edit_bag_charcoal',
    leftComponent: LeftCharcoal,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Charcoal`
  },
  {
    type: 'Micromorphology',
    icon: MicromorphologyIcon,
    apiTable: 'edit_bag_micromorphology',
    leftComponent: LeftMicromorphology,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Micromorphology`
  },
  {
    type: 'Residue',
    icon: ResidueIcon,
    apiTable: 'edit_bag_residue',
    leftComponent: LeftResidue,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Residue`
  },
  {
    type: 'Radiocarbon',
    icon: RadiocarbonIcon,
    apiTable: 'edit_bag_radiocarbon',
    leftComponent: LeftRadiocarbon,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Radiocarbon`
  },
  {
    type: 'Phytolith',
    icon: PhytolithIcon,
    apiTable: 'edit_bag_phytolith',
    leftComponent: LeftPhytolith,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Phytolith`
  },
  {
    type: 'Soil Chemistry',
    icon: SoilChemistryIcon,
    apiTable: 'edit_bag_soil_chemistry',
    leftComponent: LeftSoilChemistry,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Soil%20Chemistry`
  },
  {
    type: 'Metal',
    icon: MetalIcon,
    apiTable: 'edit_bag_metal',
    leftComponent: LeftMetal,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=ilike.Metal`
  },
  // The generic view (#60): the fields every bag has, through edit_bag.
  // "Other" is a bag_category term with no specialist page; bags with no
  // category at all reach "Uncategorised" through the uuid redirect below.
  {
    type: 'Other',
    icon: BagIcon,
    apiTable: 'edit_bag',
    leftComponent: LeftBag,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=eq.Other`
  },
  {
    type: 'Uncategorised',
    icon: BagIcon,
    apiTable: 'edit_bag',
    leftComponent: LeftBag,
    rightComponent: RightBag,
    listTable: `${listTable}?bag_category_text=is.null`
  }
];

/**
 * The category label of a bag, for the `/Bag/<uuid>` redirect. Reads
 * edit_bag, which is mirrored offline, and names the category from the
 * vocabulary in the store; skips the scope filter, since a link to the bag
 * was followed whatever the current scope.
 */
const lookupBagCategory = async (uuid) => {
  const rows = await makeRequest(
    'get', `${apiTable}?uuid=eq.${uuid}&select=${typeCol}`, {}, { 'X-Skip-Scope': '1' },
  );
  if (!rows?.length) return undefined;
  return { category: termLabel(useStore.getState().terms?.[typeCol], rows[0][typeCol]) };
};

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


const Bag = () => {
  let { type, id } = useParams(); // Grabs the uuid from the URL
  console.log("Render Bag");
  // canCreate: offline, new bags can still be made (Phase I.2).
  const { canCreate } = useMenuAccess('bag');
  const currData = useStore(state => state.currBag);
  const setCurrData = useStore(state => state.setCurrBag);
  const setCurrUuid = useStore(state => state.setCurrUuid);
  const terms = useStore(state => state.terms);
  const [initialData, setInitialData] = useState({});

  // `/Bag/<uuid>`: open the bag under its category. A bag with no category
  // opens in the generic view; a uuid that is no bag shows the list.
  useTypeRedirect({
    type,
    page: 'Bag',
    lookup: lookupBagCategory,
    configs: bagConfigs,
    fallbackCategory: 'Uncategorised',
    onNotFound: () => {
      setCurrData(null);
      useStore.getState().setTableOpen(true);
    },
  });

  const bagConfig = findConfig(bagConfigs, type);

  useEffect(() => {
    if (currData?.uuid) {
      setCurrUuid(currData.uuid);
    }
  }, [currData]);

  useLoadCurrData(
    type,
    id,
    bagConfig ? bagConfig.apiTable : apiTable,
    currData,
    setCurrData
  );

  if (bagConfig) {
    return (
      <SubClassPage
        IconComponent={bagConfig.icon}
        title={bagConfig.type}
        LeftComponent={bagConfig.leftComponent}
        RightComponent={bagConfig.rightComponent}
        listTable={bagConfig.listTable}
        listColumns={listColumns}
        subCol={subCol}
        currData={currData}
        setCurrData={setCurrData}
        paginated
        paginatedProps={{ initialSort: DEFAULT_SORT }}
        NewComp={canCreate ? () =>
          <NewMenu
            initialData={initialData}
            setCurrData={setCurrData}
            currData={currData}
            apiTable={bagConfig.apiTable}
            terms={terms[typeCol]}
            typeCol={typeCol}
            parent="bag"
          />
        : undefined}
        ListComp={() =>
          <BagList
            parent={bagConfig.type}
            listTable={bagConfig.listTable}
          />
        }
      />
    );
  }

  return (
    <>
      <PageHeader
        IconComponent={BagIcon}
        title="Bag Data"
      />
      <PageContent>
        <HalfPage>
          <OverviewSheet
            NewComp={canCreate ? () =>
              <NewMenu
                initialData={initialData}
                setCurrData={setCurrData}
                currData={currData}
                apiTable={apiTable}
                terms={terms[typeCol]}
                typeCol={typeCol}
                parent="bag"
              />
            : undefined}
          >
            <BagList parent={'bag'} listTable={listTable} />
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

export default Bag;
