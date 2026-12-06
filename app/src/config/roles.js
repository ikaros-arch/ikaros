// config/roles.js
//
// Single source of truth for the IKAROS access-control ladder on the
// frontend. This MIRRORS the server-side authorization created by
// scripts/schema-migration/keros/053_access_control_roles.sql. The API
// (PostgREST + Postgres role privileges) is the real enforcement point;
// the maps here let the UI pre-emptively show the correct read-only /
// hidden state so users don't hit failed saves.
//
// HARD roles come from Keycloak (ikaros client role -> Postgres role).
// Each user has EXACTLY ONE, read from resource_access.ikaros.roles[0].
//
// SOFT categories come from prod.actor.access (a string array). They never
// block the API — they only shape the frontend (which modules show, and
// what defaults to read-only) by mapping onto the menu-access presets in
// config/menus.js.

/** Ordered hard-role ladder, least to most privileged. */
export const ROLES = ['anonymous', 'read_only', 'user', 'specialist', 'superuser', 'admin'];

/** Human-readable labels for the hard roles. */
export const ROLE_LABELS = {
  anonymous: 'Anonymous',
  read_only: 'Read-only',
  user: 'Field user',
  specialist: 'Specialist',
  superuser: 'Superuser',
  admin: 'Administrator',
};

/** One-line description of what each hard role may do. */
export const ROLE_DESCRIPTIONS = {
  anonymous: 'Public read-only access.',
  read_only: 'Can view everything, but cannot make any changes.',
  user: 'Records field data: contexts & stratigraphy, finds, bags and media.',
  specialist: 'Studies finds: edits objects & vessels plus finds, bags and media.',
  superuser: 'Edits all data, including project structure and vocabularies.',
  admin: 'Full access, including schema changes and audit restore.',
};

/** Human-readable labels for the functional write groups. */
export const GROUP_LABELS = {
  field: 'Contexts & stratigraphy',
  finds: 'Finds, bags & media',
  analysis: 'Objects & vessel analysis',
  structure: 'Project / area / trench structure',
  vocab: 'Controlled vocabularies',
};


/**
 * Functional write groups, mirroring the migration. Each maps to the
 * top-level menu ids it governs, so the UI can decide edit vs. view.
 */
export const WRITE_GROUPS = {
  field:     ['context', 'trench', 'topo', 'map', 'relationships', 'notes'],
  // Apothiki crates and check-ins: "user" and specialist may write (072).
  finds:     ['find', 'bag', 'media', 'photogrammetry', 'findphotogrammetry', 'raster', 'apothiki'],
  analysis:  ['vessel', 'analysis'],
  // Storage locations are structure, like project and area (072).
  structure: ['project', 'area', 'apothiki.location'],
  vocab:     ['vocab'],
};

/** Which groups each hard role may WRITE. read/SELECT is universal. */
export const ROLE_WRITE_ACCESS = {
  anonymous: [],
  read_only: [],
  user:      ['field', 'finds'],
  specialist:['finds', 'analysis'],
  superuser: ['field', 'finds', 'analysis', 'structure', 'vocab'],
  admin:     ['field', 'finds', 'analysis', 'structure', 'vocab'],
};

/** Roles that can never edit anything (global read-only lock). */
export const READ_ONLY_ROLES = ['anonymous', 'read_only'];

/** The functional write groups `role` may edit, as {group, label} pairs. */
export const roleWriteGroups = (role) =>
  (ROLE_WRITE_ACCESS[role] || []).map((g) => ({ group: g, label: GROUP_LABELS[g] }));

/** True when the role has no write access at all. */
export const roleIsReadOnly = (role) =>
  !role || READ_ONLY_ROLES.includes(role);

/** True when `role` may write the functional `group` (see WRITE_GROUPS). */
export const roleCanWriteGroup = (role, group) =>
  Boolean(role) && (ROLE_WRITE_ACCESS[role] || []).includes(group);

/**
 * Resolve the write group that owns a menu id. A child listed on its own
 * ('apothiki.location') wins over its parent's group; otherwise the
 * top-level id decides.
 */
export const groupForMenuId = (menuId) => {
  const id = String(menuId);
  const owner = (key) => Object.keys(WRITE_GROUPS).find((g) => WRITE_GROUPS[g].includes(key)) || null;
  return owner(id) || owner(id.split('.')[0]);
};

/**
 * True when `role` may write the menu item `id` (e.g. 'bag.pottery').
 * Menu items whose group is unknown (home, apothiki, settings, …) are
 * treated as writable — the API remains the backstop.
 */
export const roleCanEditMenuItem = (role, id) => {
  if (roleIsReadOnly(role)) return false;
  if (role === 'admin' || role === 'superuser') return true;
  const group = groupForMenuId(id);
  return group ? roleCanWriteGroup(role, group) : true;
};

/**
 * SOFT category -> default menu-access preset (see accessPresets in
 * config/menus.js). Used to pick a sensible starting layout for a user
 * based on their prod.actor.access tags. Purely a UI default.
 */
export const SOFT_CATEGORY_PRESET = {
  pottery:    'pottery',
  obsidian:   'obsidian',
  shell:      'shell',
  supervisor: 'field',
  field:      'field',
  gis:        'view-all',
  enviro:     'field',
};

/**
 * Known soft categories stored in prod.actor.access. This is a suggestion
 * list for the picker — the field is free-form, so new tags can be added
 * on the fly. Keep the common ones here (and ideally in SOFT_CATEGORY_PRESET).
 */
export const SOFT_CATEGORIES = [
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'pottery',    label: 'Pottery' },
  { value: 'obsidian',   label: 'Obsidian' },
  { value: 'shell',      label: 'Shell' },
  { value: 'enviro',     label: 'Environmental' },
  { value: 'gis',        label: 'GIS' },
  { value: 'field',      label: 'Field' },
];

/**
 * Given the actor's `access` array, return the preset value to apply by
 * default, or null when no tag matches. First matching tag wins.
 */
export const presetForAccessTags = (accessTags) => {
  if (!Array.isArray(accessTags)) return null;
  for (const tag of accessTags) {
    const preset = SOFT_CATEGORY_PRESET[String(tag).toLowerCase()];
    if (preset) return preset;
  }
  return null;
};
