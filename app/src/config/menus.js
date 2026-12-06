/**
 * Single source of truth for the excavation sidebar menu.
 *
 * Used by both:
 *   - `components/layout/Sidebar` to render the navigation, and
 *   - `pages/Settings` to let the user choose per-item access.
 *
 * Each top-level entry has a stable `id` (used as the key in
 * `userSettings.menuAccess`) so labels/icons can change without
 * invalidating saved preferences. Sub-items also have ids, scoped
 * `<parentId>.<childId>`.
 *
 * Three-way access model: each id maps to one of
 *   - 'edit' (default): full access, item visible and writable
 *   - 'view': item visible but pages should render in read-only mode
 *   - 'hide': item is removed from the sidebar
 * stored as `userSettings.menuAccess = { [id]: 'edit' | 'view' | 'hide' }`.
 */

export const ACCESS_LEVELS = ['hide', 'view', 'edit'];
export const DEFAULT_ACCESS = 'edit';

export const excavationMenu = [
  { id: 'home', label: 'Field Entry', linkTo: '/', icon: 'OverviewIcon' },
  {
    id: 'context', label: 'Context', linkTo: '/Context', icon: 'ContextIcon',
    accordion: true,
    children: [
      { id: 'deposit', label: 'Deposit', linkTo: '/Context/Deposit', icon: 'ContextIcon' },
      { id: 'fill', label: 'Fill', linkTo: '/Context/Fill', icon: 'ContextIcon' },
      { id: 'gravefill', label: 'Grave Fill', linkTo: '/Context/GraveFill', icon: 'ContextIcon' },
      { id: 'cut', label: 'Cut', linkTo: '/Context/Cut', icon: 'ContextIcon' },
      { id: 'surface', label: 'Surface', linkTo: '/Context/Surface', icon: 'ContextIcon' },
      { id: 'structure', label: 'Structure', linkTo: '/Context/Structure', icon: 'ContextIcon' },
      { id: 'section', label: 'Section', linkTo: '/Context/Section', icon: 'ContextIcon' },
    ],
  },
  { id: 'trench', label: 'Trench', linkTo: '/Trench', icon: 'TrenchIcon' },
  { id: 'area', label: 'Area', linkTo: '/Area', icon: 'AreaIcon' },
  { id: 'project', label: 'Project', linkTo: '/Project', icon: 'ProjectIcon' },
  { id: 'find', label: 'Find', linkTo: '/Find', icon: 'FindIcon' },
  {
    id: 'bag', label: 'Bag', linkTo: '/Bag', icon: 'BagIcon', accordion: true,
    children: [
      { id: 'pottery', label: 'Pottery', linkTo: '/Bag/Pottery', icon: 'PotteryIcon' },
      { id: 'obsidian', label: 'Obsidian', linkTo: '/Bag/Obsidian', icon: 'ObsidianIcon' },
      { id: 'animalbone', label: 'Animal Bone', linkTo: '/Bag/AnimalBone', icon: 'AnimalBoneIcon' },
      { id: 'humanbone', label: 'Human Bone', linkTo: '/Bag/HumanBone', icon: 'HumanBoneIcon' },
      { id: 'fish', label: 'Fish', linkTo: '/Bag/Fish', icon: 'FishIcon' },
      { id: 'shell', label: 'Shell', linkTo: '/Bag/Shell', icon: 'ShellIcon' },
      { id: 'flotation', label: 'Flotation', linkTo: '/Bag/Flotation', icon: 'FlotationIcon' },
      { id: 'seed', label: 'Seed', linkTo: '/Bag/Seed', icon: 'SeedIcon' },
      { id: 'charcoal', label: 'Charcoal', linkTo: '/Bag/Charcoal', icon: 'CharcoalIcon' },
      { id: 'micromorphology', label: 'Micromorphology', linkTo: '/Bag/Micromorphology', icon: 'MicromorphologyIcon' },
      { id: 'residue', label: 'Residue', linkTo: '/Bag/Residue', icon: 'ResidueIcon' },
      { id: 'radiocarbon', label: 'Radiocarbon', linkTo: '/Bag/Radiocarbon', icon: 'RadiocarbonIcon' },
      { id: 'phytolith', label: 'Phytolith', linkTo: '/Bag/Phytolith', icon: 'PhytolithIcon' },
      { id: 'soilchemistry', label: 'Soil Chemistry', linkTo: '/Bag/SoilChemistry', icon: 'SoilChemistryIcon' },
      { id: 'metal', label: 'Metal', linkTo: '/Bag/Metal', icon: 'MetalIcon' },
    ],
  },
  {
    id: 'vessel', label: 'Vessel', linkTo: '/Vessel', icon: 'VesselIcon', accordion: true,
    children: [
      { id: 'pottery', label: 'Pottery', linkTo: '/Vessel/Pottery', icon: 'PotteryIcon' },
    ],
  },
  {
    id: 'analysis', label: 'Analysis', linkTo: '/Analysis', icon: 'AnalysisIcon', accordion: true,
    children: [
      { id: 'pottery', label: 'Pottery', linkTo: '/Analysis/Pottery', icon: 'PotteryIcon' },
      { id: 'obsidian', label: 'Obsidian', linkTo: '/Analysis/Obsidian', icon: 'ObsidianIcon' },
      { id: 'animalbone', label: 'Animal Bone', linkTo: '/Analysis/AnimalBone', icon: 'AnimalBoneIcon' },
      { id: 'humanbone', label: 'Human Bone', linkTo: '/Analysis/HumanBone', icon: 'HumanBoneIcon' },
      { id: 'fish', label: 'Fish', linkTo: '/Analysis/Fish', icon: 'FishIcon' },
      { id: 'shell', label: 'Shell', linkTo: '/Analysis/Shell', icon: 'ShellIcon' },
      { id: 'flotation', label: 'Flotation', linkTo: '/Analysis/Flotation', icon: 'FlotationIcon' },
      { id: 'seed', label: 'Seed', linkTo: '/Analysis/Seed', icon: 'SeedIcon' },
      { id: 'charcoal', label: 'Charcoal', linkTo: '/Analysis/Charcoal', icon: 'CharcoalIcon' },
      { id: 'micromorphology', label: 'Micromorphology', linkTo: '/Analysis/Micromorphology', icon: 'MicromorphologyIcon' },
      { id: 'residue', label: 'Residue', linkTo: '/Analysis/Residue', icon: 'ResidueIcon' },
      { id: 'radiocarbon', label: 'Radiocarbon', linkTo: '/Analysis/Radiocarbon', icon: 'RadiocarbonIcon' },
      { id: 'phytolith', label: 'Phytolith', linkTo: '/Analysis/Phytolith', icon: 'PhytolithIcon' },
      { id: 'soilchemistry', label: 'Soil Chemistry', linkTo: '/Analysis/SoilChemistry', icon: 'SoilChemistryIcon' },
      { id: 'metal', label: 'Metal', linkTo: '/Analysis/Metal', icon: 'MetalIcon' },
    ],
  },
  { id: 'topo', label: 'Topo Point', linkTo: '/Topo', icon: 'TopoIcon' },
  { id: 'map', label: 'Map', linkTo: '/Map', icon: 'MapIcon' },
  { id: 'relationships', label: 'Relationships', linkTo: '/Relationships', icon: 'RelationshipIcon' },
  {
    id: 'vocabulary', label: 'Vocabulary', linkTo: '/Vocabulary/Term', icon: 'TermIcon', accordion: true,
    children: [
      { id: 'term', label: 'Term', linkTo: '/Vocabulary/Term', icon: 'TermIcon' },
      { id: 'chronology', label: 'Chronology', linkTo: '/Vocabulary/Chronology', icon: 'ChronologyIcon' },
      { id: 'actor', label: 'Actor', linkTo: '/Vocabulary/Actor', icon: 'ActorIcon' },
    ],
  },
  {
    id: 'media', label: 'Media', linkTo: '/Media', icon: 'MediaIcon', accordion: true,
    children: [
      { id: 'field', label: 'Field Photo', linkTo: '/Media/Field', icon: 'MediaIcon' },
      { id: 'find', label: 'Find Photo', linkTo: '/Media/Find', icon: 'MediaIcon' },
      { id: 'bag', label: 'Bag Photo', linkTo: '/Media/Bag', icon: 'MediaIcon' },
      { id: 'vessel', label: 'Vessel Photo', linkTo: '/Media/Vessel', icon: 'MediaIcon' },
      { id: 'raster', label: 'Raster', linkTo: '/Media/Raster', icon: 'MediaIcon' },
      { id: 'photogrammetry', label: 'Photogrammetry', linkTo: '/Media/Photogrammetry', icon: 'MediaIcon' },
      { id: 'findphotogrammetry', label: 'Find Photogrammetry', linkTo: '/Media/Findphotogrammetry', icon: 'MediaIcon' },
    ],
  },
  {
    id: 'apothiki', label: 'Apothiki', linkTo: '/Apothiki', icon: 'ApothikiIcon', accordion: true,
    children: [
      { id: 'check', label: 'Bag check', linkTo: '/Apothiki/Check', icon: 'CheckInIcon' },
      { id: 'crate', label: 'Crates', linkTo: '/Apothiki/Crate', icon: 'CrateIcon' },
      { id: 'location', label: 'Locations', linkTo: '/Apothiki/Location', icon: 'StoreLocationIcon' },
    ],
  },
  { id: 'notes', label: 'Notes', linkTo: '/Notes', icon: 'NotesIcon' },
];

/**
 * Returns the access level ('hide' | 'view' | 'edit') for a given
 * menu item id (e.g. 'bag' or 'bag.pottery'). Falls back to
 * `DEFAULT_ACCESS` when no preference has been set.
 */
export const getMenuItemAccess = (id, menuAccess) => {
  if (!menuAccess || typeof menuAccess !== 'object') return DEFAULT_ACCESS;
  const v = menuAccess[id];
  return ACCESS_LEVELS.includes(v) ? v : DEFAULT_ACCESS;
};

export const isMenuItemHidden = (id, menuAccess) =>
  getMenuItemAccess(id, menuAccess) === 'hide';

/**
 * Build a `menuAccess` object for a preset. `allowList` may be:
 *   - an array of ids (top-level or `parent.child`) — those ids keep
 *     the default 'edit' level, everything else is hidden.
 *   - an object map `{ id: 'edit' | 'view' }` — listed ids get the
 *     given level, everything else is hidden. Use this to grant
 *     read-only access to context/trench while still allowing edits
 *     on a specific category.
 *
 * Children are auto-hidden when their parent isn't in the list. When
 * a parent is included only as 'view', its 'edit' children are
 * clamped to 'view' at runtime by `useMenuAccess` — no need to
 * restate that here.
 */
const buildHideAllExcept = (allowList) => {
  const isArray = Array.isArray(allowList);
  const allowed = isArray ? new Set(allowList) : new Set(Object.keys(allowList));
  const levelFor = (id) => {
    if (isArray) return null; // null → omit (default 'edit')
    return allowList[id] === 'view' ? 'view' : null;
  };
  const result = {};
  for (const item of excavationMenu) {
    if (!allowed.has(item.id)) {
      result[item.id] = 'hide';
      continue;
    }
    const lvl = levelFor(item.id);
    if (lvl) result[item.id] = lvl;
    if (item.children) {
      for (const child of item.children) {
        const childId = `${item.id}.${child.id}`;
        if (!allowed.has(childId)) {
          result[childId] = 'hide';
        } else {
          const childLvl = levelFor(childId);
          if (childLvl) result[childId] = childLvl;
        }
      }
    }
  }
  return result;
};

/**
 * Named presets the user can pick from in Settings to quickly switch
 * between common access patterns. `menuAccess: null` is a sentinel
 * meaning "do not change anything" — used for the 'Custom' option
 * shown when current settings don't match any preset.
 */
export const accessPresets = [
  { value: 'edit-all', label: 'Edit all', menuAccess: {} },
  {
    value: 'view-all',
    label: 'View all',
    menuAccess: Object.fromEntries(
      excavationMenu.map((i) => [i.id, 'view'])
    ),
  },
  {
    value: 'field',
    label: 'Field',
    menuAccess: buildHideAllExcept({
      'home': 'edit',
      'context': 'edit',
      'context.deposit': 'edit',
      'context.fill': 'edit',
      'context.gravefill': 'edit',
      'context.cut': 'edit',
      'context.surface': 'edit',
      'context.structure': 'edit',
      'context.section': 'edit',
      'trench': 'edit',
      'find': 'edit',
      'bag': 'edit',
      'topo': 'edit',
      'map': 'edit',
      'relationships': 'edit',
      'media': 'edit',
      'field': 'edit',
      'find': 'edit',
      'bag': 'edit',
      'vessel': 'edit',
      'raster': 'edit',
      'photogrammetry': 'edit',
      'findphotogrammetry': 'edit',
      'apothiki': 'edit',
      'apothiki.check': 'edit',
      'apothiki.crate': 'edit',
      'apothiki.location': 'view',
      'notes': 'edit',
    }),
  },
  {
    value: 'pottery',
    label: 'Pottery',
    menuAccess: buildHideAllExcept({
      context: 'view',
      trench: 'view',
      bag: 'edit',
      'bag.pottery': 'edit',
      vessel: 'edit',
      'vessel.pottery': 'edit',
      analysis: 'edit',
      'analysis.pottery': 'edit',
      notes: 'edit',
    }),
  },
  {
    value: 'obsidian',
    label: 'Obsidian',
    menuAccess: buildHideAllExcept({
      context: 'view',
      trench: 'view',
      bag: 'edit',
      'bag.obsidian': 'edit',
      analysis: 'edit',
      'analysis.obsidian': 'edit',
      notes: 'edit',
    }),
  },
  {
    value: 'shell',
    label: 'Shell',
    menuAccess: buildHideAllExcept({
      context: 'view',
      trench: 'view',
      bag: 'edit',
      'bag.shell': 'edit',
      analysis: 'edit',
      'analysis.shell': 'edit',
      notes: 'edit',
    }),
  },
  {
    value: 'flotation',
    label: 'Flotation',
    menuAccess: buildHideAllExcept({
      context: 'view',
      trench: 'view',
      bag: 'edit',
      'bag.flotation': 'edit',
      analysis: 'edit',
      'analysis.flotation': 'edit',
      notes: 'edit',
    }),
  },
  { value: 'custom', label: 'Custom', menuAccess: null },
];

/**
 * Returns the preset value whose `menuAccess` matches the given
 * `menuAccess` object exactly, or `'custom'` if none match.
 */
export const matchPreset = (menuAccess) => {
  const current = menuAccess || {};
  for (const preset of accessPresets) {
    if (!preset.menuAccess) continue;
    const keys = Object.keys(preset.menuAccess);
    const currentKeys = Object.keys(current);
    if (keys.length !== currentKeys.length) continue;
    if (keys.every((k) => preset.menuAccess[k] === current[k])) {
      return preset.value;
    }
  }
  return 'custom';
};
