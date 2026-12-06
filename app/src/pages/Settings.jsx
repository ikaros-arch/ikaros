import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import Grid from '@mui/material/Grid';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Divider from '@mui/material/Divider';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Tooltip from '@mui/material/Tooltip';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Accordion from '@mui/material/Accordion';
import AccordionSummary from '@mui/material/AccordionSummary';
import AccordionDetails from '@mui/material/AccordionDetails';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import VisibilityIcon from '@mui/icons-material/Visibility';
import EditIcon from '@mui/icons-material/Edit';

import { SettingsIcon } from 'components/LocalIcons';
import { useStore } from '@/stores/store';
import { useKeycloak } from '@react-keycloak/web';
import { NavRight } from 'components/layout/NavMenu';
import HelpLink from 'components/HelpLink';
import { DataSubEntry, FullPage, PageContent } from 'components/layout/Sheets';
import { MultiSelect } from 'components/input/InputFields';
import {
  excavationMenu,
  getMenuItemAccess,
  DEFAULT_ACCESS,
  accessPresets,
  matchPreset,
} from '@/config/menus';
import {
  ROLE_LABELS,
  ROLE_DESCRIPTIONS,
  roleWriteGroups,
  presetForAccessTags,
} from '@/config/roles';
import { useUserSettings } from 'hooks/useUserSettings';
import { SCOPE_DIMENSIONS } from 'services/scopeFilter';
import GpsSourceCard from 'components/gps/GpsSourceCard';
import OfflineDataCard from 'components/OfflineDataCard';
import { isNativeApp } from 'helpers/platform';

/** Soft cap (per dimension) before PostgREST `in.(...)` URLs get too long. */
const SCOPE_SOFT_CAP = 50;
/**
 * 3-way access toggle for a single menu item.
 *   hide — item is removed from the sidebar
 *   view — item is shown but pages should render in read-only mode
 *   edit — full access (default)
 */
const AccessToggle = ({ id, label, value, onChange, allowEdit = true }) => (
  <Box
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1,
      py: 0.25,
    }}
  >
    <ToggleButtonGroup
      exclusive
      size="small"
      value={value}
      onChange={(_, next) => {
        if (next) onChange(id, next);
      }}
    >
      <ToggleButton value="hide" aria-label="hide">
        <Tooltip title="Hide from sidebar"><VisibilityOffIcon fontSize="small" /></Tooltip>
      </ToggleButton>
      <ToggleButton value="view" aria-label="view only">
        <Tooltip title="View only (read-only)"><VisibilityIcon fontSize="small" /></Tooltip>
      </ToggleButton>
      <ToggleButton value="edit" aria-label="edit" disabled={!allowEdit}>
        <Tooltip title={allowEdit ? 'Full access (edit)' : 'Parent is view-only'}>
          <span><EditIcon fontSize="small" /></span>
        </Tooltip>
      </ToggleButton>
    </ToggleButtonGroup>
    <Typography variant="body2">{label}</Typography>
  </Box>
);

const MenuVisibilityCard = () => {
  const { settings, updateSetting } = useUserSettings();
  const menuAccess = settings.menuAccess || {};

  const setAccess = (id, level) => {
    const next = { ...menuAccess };
    if (level === DEFAULT_ACCESS) {
      // store only non-default values to keep the json compact
      delete next[id];
    } else {
      next[id] = level;
    }
    updateSetting('menuAccess', next);
  };

  const currentPreset = matchPreset(menuAccess);

  const applyPreset = (value) => {
    const preset = accessPresets.find((p) => p.value === value);
    if (!preset || preset.menuAccess === null) return;
    updateSetting('menuAccess', preset.menuAccess);
  };

  return (
    <DataSubEntry heading="Sidebar access">
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" sx={{ mb: 1 }}>
          Choose access per item: <strong>hide</strong> removes it from
          the sidebar, <strong>view</strong> keeps it visible but
          read-only, <strong>edit</strong> is full access. The global
          Edit switch in the sidebar is a master cap &mdash; turning it
          off forces every item into view mode regardless of the
          settings here.
        </Typography>
      </Grid>
      <Grid size={{ xs: 12 }} sx={{ mb: 1 }}>
        <FormControl size="small" fullWidth>
          <InputLabel id="access-preset-label">Preset</InputLabel>
          <Select
            labelId="access-preset-label"
            label="Preset"
            value={currentPreset}
            onChange={(e) => applyPreset(e.target.value)}
          >
            {accessPresets.map((p) => (
              <MenuItem key={p.value} value={p.value} disabled={p.value === 'custom'}>
                {p.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      </Grid>
      <Grid
        size={{ xs: 12 }}
        sx={{
          // Long item list scrolls inside the card so the overall
          // page layout stays fixed.
          maxHeight: 'calc(100vh - var(--top-bar-height) - var(--header-height) - var(--bottom-menu-height) - 15em)',
          overflowY: 'auto',
        }}
      >
        {excavationMenu.map((item) => {
          const itemAccess = getMenuItemAccess(item.id, menuAccess);
          // When the parent module is view-only, children may not be
          // promoted to edit. We also clamp the displayed value so a
          // previously-saved 'edit' shows as 'view' until the parent
          // is restored.
          const parentAllowsChildEdit = itemAccess === 'edit';
          return (
            <Box key={item.id} sx={{ mb: 1 }}>
              <AccessToggle
                id={item.id}
                label={item.label}
                value={itemAccess}
                onChange={setAccess}
              />
              {item.children && itemAccess !== 'hide' && (
                <Box sx={{ pl: 3 }}>
                  {item.children.map((child) => {
                    const childId = `${item.id}.${child.id}`;
                    const stored = getMenuItemAccess(childId, menuAccess);
                    const displayed = (!parentAllowsChildEdit && stored === 'edit')
                      ? 'view'
                      : stored;
                    return (
                      <AccessToggle
                        key={childId}
                        id={childId}
                        label={child.label}
                        value={displayed}
                        onChange={setAccess}
                        allowEdit={parentAllowsChildEdit}
                      />
                    );
                  })}
                </Box>
              )}
            </Box>
          );
        })}
      </Grid>
    </DataSubEntry>
  );
};

/**
 * Data scope picker. The three multi-selects narrow every list read
 * across the app (see services/scopeFilter.js). Each is independent;
 * selections AND together across dimensions, OR within a dimension.
 *
 * Notes:
 *   - The pickers themselves bypass scope via `X-Skip-Scope` so the
 *     full list is always available.
 *   - DB persistence is debounced to avoid PATCH-per-checkbox.
 *   - After a scope change the data caches are reloaded so users
 *     see the effect without navigating.
 */
const DataScopeCard = () => {
  const { settings, replaceSettings } = useUserSettings();
  const projects = useStore(state => state.projects) || [];
  const areas = useStore(state => state.areas) || [];
  const trenches = useStore(state => state.trenches) || [];
  const setSnackbarData = useStore(state => state.setSnackbarData);
  const setSnackbarOpen = useStore(state => state.setSnackbarOpen);

  const persisted = {
    scopeProjects: settings.scopeProjects || [],
    scopeAreas: settings.scopeAreas || [],
    scopeTrenches: settings.scopeTrenches || [],
  };

  // Staged local edits — user clicks Save to persist.
  const [draft, setDraft] = useState(persisted);
  // Re-sync from upstream when persisted settings change (e.g. after
  // a successful save or external update).
  useEffect(() => {
    setDraft({
      scopeProjects: settings.scopeProjects || [],
      scopeAreas: settings.scopeAreas || [],
      scopeTrenches: settings.scopeTrenches || [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    JSON.stringify(settings.scopeProjects || []),
    JSON.stringify(settings.scopeAreas || []),
    JSON.stringify(settings.scopeTrenches || []),
  ]);

  const dirty = (
    JSON.stringify(draft.scopeProjects) !== JSON.stringify(persisted.scopeProjects)
    || JSON.stringify(draft.scopeAreas) !== JSON.stringify(persisted.scopeAreas)
    || JSON.stringify(draft.scopeTrenches) !== JSON.stringify(persisted.scopeTrenches)
  );

  const handleChange = (key, value) => {
    let next = Array.isArray(value) ? value : [];
    if (next.length > SCOPE_SOFT_CAP) {
      next = next.slice(0, SCOPE_SOFT_CAP);
      setSnackbarData({
        actionType: 'save',
        messageType: 'warning',
        messageText: `Scope limited to ${SCOPE_SOFT_CAP} items per dimension to keep query URLs short.`,
      });
      setSnackbarOpen(true);
    }
    setDraft((prev) => ({ ...prev, [key]: next }));
  };

  const save = async () => {
    // Single PATCH carrying all three scope keys merged into the
    // existing settings blob. Sequential per-key calls would each
    // read a stale `settings` closure and clobber each other.
    await replaceSettings({
      ...settings,
      scopeProjects: draft.scopeProjects,
      scopeAreas: draft.scopeAreas,
      scopeTrenches: draft.scopeTrenches,
    });
    setSnackbarData({
      actionType: 'save',
      messageType: 'success',
      messageText: 'Data scope saved.',
    });
    setSnackbarOpen(true);
  };

  const reset = () => setDraft(persisted);

  const renderRow = (key, label, options, optionLabel) => {
    const currData = { [key]: draft[key] };
    const setCurrData = (nextOrFn) => {
      const out = typeof nextOrFn === 'function' ? nextOrFn(currData) : nextOrFn;
      handleChange(key, out[key] || []);
    };
    const n = (draft[key] || []).length;
    return (
      <Grid key={key} size={{ xs: 12 }}>
        <MultiSelect
          name={key}
          label={`${label}${n ? ` (${n})` : ''}`}
          options={options}
          optionLabel={optionLabel}
          optionValue="uuid"
          currData={currData}
          setCurrData={setCurrData}
        />
      </Grid>
    );
  };

  const summary = SCOPE_DIMENSIONS.map((dim) => {
    const key = dim === 'project' ? 'scopeProjects'
      : dim === 'area' ? 'scopeAreas' : 'scopeTrenches';
    const n = (draft[key] || []).length;
    const label = dim === 'project' ? 'projects'
      : dim === 'area' ? 'areas' : 'trenches';
    return { key, text: n === 0 ? `all ${label}` : `${n} ${label}` };
  });

  return (
    <DataSubEntry heading="Data scope">
      <Grid size={{ xs: 12 }}>
        <Typography variant="body2" sx={{ mb: 1 }}>
          Narrow every list and map to a subset of the data. Leave a
          row empty to apply no filter on that dimension. Filters are
          AND-combined across rows.
        </Typography>
      </Grid>
      <Grid size={{ xs: 12 }} sx={{ mb: 1 }}>
        <Stack direction="row" spacing={1} sx={{
          flexWrap: "wrap"
        }}>
          {summary.map((s) => (
            <Chip key={s.key} label={s.text} size="small" variant="outlined" />
          ))}
        </Stack>
      </Grid>
      {renderRow('scopeProjects', 'Projects', projects, 'title')}
      {renderRow('scopeAreas', 'Areas', areas, 'title')}
      {renderRow('scopeTrenches', 'Trenches', trenches, 'title')}
      <Grid size={{ xs: 12 }} sx={{ mt: 1 }}>
        <Stack direction="row" spacing={1} sx={{
          justifyContent: "flex-end"
        }}>
          <Button onClick={reset} disabled={!dirty} size="small">
            Reset
          </Button>
          <Button
            variant="contained"
            onClick={save}
            disabled={!dirty}
            size="small"
          >
            Save scope
          </Button>
        </Stack>
      </Grid>
    </DataSubEntry>
  );
};

const SupervisorCard = () => (
  <DataSubEntry heading="Supervisor tools">
    <Grid size={{ xs: 12 }}>
      <Typography variant="body2">
        Supervisor-only settings will appear here (e.g. trench
        defaults, team management).
      </Typography>
    </Grid>
  </DataSubEntry>
);

/**
 * Read-only summary of the signed-in user's own permissions: the HARD
 * role (Keycloak -> Postgres, the real enforcement) and the SOFT
 * categories (prod.actor.access, which only shape this frontend).
 */
const PermissionsCard = () => {
  const userRole = useStore((state) => state.userRole);
  const activeActor = useStore((state) => state.activeActor);

  const roleLabel = ROLE_LABELS[userRole] || userRole || 'Unknown';
  const roleDesc = ROLE_DESCRIPTIONS[userRole] || '';
  const writeGroups = roleWriteGroups(userRole);
  const softTags = Array.isArray(activeActor?.access) ? activeActor.access : [];
  const preset = presetForAccessTags(softTags);

  return (
    <DataSubEntry heading="Your access">
      <Grid size={{ xs: 12 }}>
        <Typography variant="overline" sx={{
          color: "text.secondary"
        }}>
          Role (set in Keycloak, enforced by the database)
        </Typography>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            mb: 0.5
          }}>
          <Chip label={roleLabel} color="primary" size="small" />
        </Stack>
        {roleDesc && (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mb: 1
            }}>
            {roleDesc}
          </Typography>
        )}
        <Typography variant="body2" sx={{ mb: 0.5 }}>
          <strong>Can edit:</strong>
        </Typography>
        {writeGroups.length ? (
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{
              flexWrap: "wrap",
              mb: 1
            }}>
            {writeGroups.map((g) => (
              <Chip key={g.group} label={g.label} size="small" variant="outlined" />
            ))}
          </Stack>
        ) : (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mb: 1
            }}>
            View only &mdash; no editing.
          </Typography>
        )}
      </Grid>
      <Grid size={{ xs: 12 }}>
        <Divider sx={{ mb: 1 }} />
        <Typography variant="overline" sx={{
          color: "text.secondary"
        }}>
          Categories (shape this app only)
        </Typography>
        {softTags.length ? (
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{
              flexWrap: "wrap",
              mt: 0.5
            }}>
            {softTags.map((t) => (
              <Chip key={t} label={t} size="small" />
            ))}
          </Stack>
        ) : (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mt: 0.5
            }}>
            No categories set.
          </Typography>
        )}
        {preset && (
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
              mt: 1
            }}>
            Suggested layout preset: <strong>{preset}</strong>. Apply it in
            &ldquo;Sidebar access&rdquo;.
          </Typography>
        )}
      </Grid>
    </DataSubEntry>
  );
};

/**
 * Read-only view of the signed-in user's OIDC token (JWT) claims. Useful
 * for debugging auth: shows identity, roles and token lifetime, plus the
 * full decoded payload. Nothing here is editable.
 */
const TokenInfoCard = () => {
  const { keycloak } = useKeycloak();
  const token = keycloak?.tokenParsed;
  const kcClient = useStore((state) => state.env.kcClient);
  const kcRoleClient = useStore((state) => state.env.kcRoleClient);

  if (!keycloak?.authenticated || !token) {
    return (
      <DataSubEntry heading="Token (JWT)">
        <Grid size={{ xs: 12 }}>
          <Typography variant="body2" sx={{
            color: "text.secondary"
          }}>
            Not signed in &mdash; no token available.
          </Typography>
        </Grid>
      </DataSubEntry>
    );
  }

  const fmtTime = (secs) =>
    typeof secs === 'number' ? new Date(secs * 1000).toLocaleString() : '\u2014';

  const roleClientRoles = (token.resource_access?.[kcRoleClient]?.roles || []).join(', ');
  const loginClientRoles = (token.resource_access?.[kcClient]?.roles || []).join(', ');

  const claims = [
    ['Username', token.preferred_username],
    ['Name', token.name],
    ['Email', token.email],
    ['Subject (sub)', token.sub],
    ['Issuer (iss)', token.iss],
    [`DB role (${kcRoleClient})`, roleClientRoles || '\u2014'],
    ...(kcClient && kcClient !== kcRoleClient
      ? [[`Login roles (${kcClient})`, loginClientRoles || '\u2014']]
      : []),
    ['Realm roles', (token.realm_access?.roles || []).join(', ') || '\u2014'],
    ['Issued at', fmtTime(token.iat)],
    ['Expires', fmtTime(token.exp)],
  ];

  return (
    <DataSubEntry heading="Token (JWT)">
      <Grid size={{ xs: 12 }}>
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
            mb: 1
          }}>
          Your current sign-in token, decoded. Read-only &mdash; managed by
          Keycloak.
        </Typography>
        <Box component="dl" sx={{ m: 0 }}>
          {claims.map(([label, value]) => (
            <Box
              key={label}
              sx={{ display: 'flex', gap: 1, py: 0.25, alignItems: 'baseline' }}
            >
              <Typography
                component="dt"
                variant="caption"
                sx={{
                  color: "text.secondary",
                  minWidth: 130,
                  flexShrink: 0
                }}>
                {label}
              </Typography>
              <Typography
                component="dd"
                variant="body2"
                sx={{ m: 0, wordBreak: 'break-word' }}
              >
                {value || '\u2014'}
              </Typography>
            </Box>
          ))}
        </Box>
      </Grid>
      <Grid size={{ xs: 12 }} sx={{ mt: 1 }}>
        <Accordion disableGutters elevation={0} sx={{ '&:before': { display: 'none' } }}>
          <AccordionSummary
            expandIcon={<ExpandMoreIcon />}
            sx={{ px: 0, minHeight: 0 }}
          >
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              Full decoded payload
            </Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ px: 0 }}>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1,
                fontSize: '0.75rem',
                bgcolor: 'action.hover',
                borderRadius: 1,
                overflowX: 'auto',
                maxHeight: '20em',
              }}
            >
              {JSON.stringify(token, null, 2)}
            </Box>
          </AccordionDetails>
        </Accordion>
      </Grid>
    </DataSubEntry>
  );
};

const AdminCard = () => (
  <DataSubEntry heading="Admin tools">
    <Grid size={{ xs: 12 }}>
      <Typography variant="body2">
        Admin-only settings will appear here (e.g. site-wide defaults,
        feature flags).
      </Typography>
    </Grid>
  </DataSubEntry>
);

const Settings = () => {
  const userRole = useStore(state => state.userRole);
  const activeActor = useStore(state => state.activeActor);
  const isAdmin = userRole === 'admin';
  const isSuperuser = isAdmin || userRole === 'superuser';
  const { hash } = useLocation();

  // Deep links like /settings#settings-gps (from the GPS toolbar) scroll to the card.
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(hash.slice(1));
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  // Right-nav jump targets (same NavRight pattern the excavation modules
  // use). `scrollTarget` is the id on each card wrapper below. Order here
  // is the nav order; the visual layout is a two-column split.
  const navItems = [
    { scrollTarget: 'settings-access', title: 'Your access', iconClass: 'fa fa-key fa-fw' },
    { scrollTarget: 'settings-token', title: 'Token (JWT)', iconClass: 'fa fa-id-card-o fa-fw' },
    { scrollTarget: 'settings-scope', title: 'Data scope', iconClass: 'fa fa-filter fa-fw' },
    { scrollTarget: 'settings-gps', title: 'GPS source', iconClass: 'fa fa-location-arrow fa-fw' },
    ...(isNativeApp()
      ? [{ scrollTarget: 'settings-offline', title: 'Offline data', iconClass: 'fa fa-cloud-download fa-fw' }]
      : []),
    ...(isSuperuser
      ? [{ scrollTarget: 'settings-supervisor', title: 'Supervisor tools', iconClass: 'fa fa-user-secret fa-fw' }]
      : []),
    ...(isAdmin
      ? [{ scrollTarget: 'settings-admin', title: 'Admin tools', iconClass: 'fa fa-cogs fa-fw' }]
      : []),
    { scrollTarget: 'settings-menu', title: 'Sidebar access', iconClass: 'fa fa-bars fa-fw' },
  ];

  return (
    <>
      <header className="w3-container">
        <Typography variant="h5" gutterBottom>
          <SettingsIcon /> Settings
          <HelpLink
            page="Data Management/Access Control"
            tooltip="Help: access levels & permissions"
            sx={{ ml: 0.5, verticalAlign: 'middle' }}
          />
        </Typography>
        {activeActor && (
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            Signed in as {activeActor.name || activeActor.email}
            {userRole && <> &middot; role: {userRole}</>}
          </Typography>
        )}
      </header>
      <PageContent>
        <FullPage scroll>
          <Grid container spacing={2} sx={{
            alignItems: "flex-start"
          }}>
            {/* Left column */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Stack spacing={2}>
                <Box id="settings-scope" sx={{ scrollMarginTop: '8px' }}>
                  <DataScopeCard />
                </Box>
                <Box id="settings-menu" sx={{ scrollMarginTop: '8px' }}>
                  <MenuVisibilityCard />
                </Box>
                {isSuperuser && (
                  <Box id="settings-supervisor" sx={{ scrollMarginTop: '8px' }}>
                    <SupervisorCard />
                  </Box>
                )}
                {isAdmin && (
                  <Box id="settings-admin" sx={{ scrollMarginTop: '8px' }}>
                    <AdminCard />
                  </Box>
                )}
              </Stack>
            </Grid>
            {/* Right column */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Stack spacing={2}>
                <Box id="settings-offline" sx={{ scrollMarginTop: '8px' }}>
                  <OfflineDataCard />
                </Box>
                <Box id="settings-gps" sx={{ scrollMarginTop: '8px' }}>
                  <GpsSourceCard />
                </Box>
                <Box id="settings-access" sx={{ scrollMarginTop: '8px' }}>
                  <PermissionsCard />
                </Box>
                <Box id="settings-token" sx={{ scrollMarginTop: '8px' }}>
                  <TokenInfoCard />
                </Box>
              </Stack>
            </Grid>
          </Grid>
          <Divider sx={{ my: 2 }} />
          <Typography variant="caption" sx={{
            color: "text.secondary"
          }}>
            Sidebar access changes save automatically. The data scope
            requires you to click <strong>Save scope</strong>. The GPS source is
            remembered on this device only.
          </Typography>
          <NavRight menuItems={navItems} />
        </FullPage>
      </PageContent>
    </>
  );
};

export default Settings;
