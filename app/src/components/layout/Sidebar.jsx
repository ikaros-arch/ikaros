import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { isMobile } from 'react-device-detect';
import { useKeycloak } from '@react-keycloak/web';
import FormGroup from '@mui/material/FormGroup';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import { useStore } from '@/stores/store';
import { resolveServerUrl } from 'helpers/platform';
import { useOfflineStatus } from 'hooks/useOfflineStatus';
import { NavButton, AccordionNav, SidebarContext } from 'components/buttons/NavButton';
import { excavationMenu, isMenuItemHidden } from '@/config/menus';
import * as LocalIcons from 'components/LocalIcons';

// One import of LocalIcons: the menus look icons up by name (LocalIcons[item.icon]),
// the fixed entries below use them directly.
const {
  DocumentaryIcon,
  LiteraryIcon,
  ArchIcon,
  VisualIcon,
  OverviewIcon,
  RelationshipIcon,
  TermIcon,
  MediaIcon,
  MapIcon,
  AboutIcon,
  ContextIcon,
  TrenchIcon,
  SettingsIcon,
  NotesIcon,
  FindIcon,
  BagIcon,
  VesselIcon,
  HomeIcon,
  LineIcon,
  TractIcon,
  ScapeIcon,
  FeatureIcon,
  SampleIcon,
  ResourceIcon,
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
  MetalIcon,
  TopoIcon,
  ApothikiIcon,
  AnalysisIcon,
  AuditIcon,
} = LocalIcons;

const SidebarComponent = ({ sidebarVisible, setSidebarVisible }) => {
  // Use useMemo to only get the value once on initial render
  // This behaves like getState() but follows hook rules
  const modules = useMemo(() => {
    return useStore.getState().modules;
  }, []);
  const editMode = useStore(state => state.editMode);
  const setEditMode = useStore(state => state.setEditMode);
  const { offline } = useOfflineStatus();
  const offlineAuthoring = useStore(state => state.offlineAuthoring);
  const toggleMode = () => setEditMode(!editMode);
  const userSettings = useStore(state => state.userSettings) || {};
  const menuAccess = userSettings.menuAccess || {};
  const userRole = useStore(state => state.userRole);
  const wikiUrl = useStore(state => state.env.wikiUrl);
  const domainName = useStore(state => state.env.domainName);
  const { keycloak } = useKeycloak();

  // Which AccordionNav section is currently expanded; only one at a time.
  // Keyed by the section's `linkTo` path.
  const [openSection, setOpenSection] = useState(null);

  // Close the sidebar with the close button
  function w3_close() {
    setSidebarVisible(false);
  }

  useEffect(() => {
    // Get the Sidebar
    var menuSidebar = document.getElementById("menuSidebar");
    
    // Get the DIV with overlay effect
    var overlayBg = document.getElementById("myOverlay");

    if (sidebarVisible) {
      menuSidebar.style.display = 'block';
      overlayBg.style.display = 'block';
    } else {
      menuSidebar.style.display = 'none';
      overlayBg.style.display = 'none';
    }
  }, [sidebarVisible]);

  return (
    <>
      <nav className={`w3-sidebar w3-collapse w3-white w3-animate-left${isMobile ? ' sidebar-clear-bottom-bar' : ''}`} style={{zIndex:1001,width:"200px"}} id="menuSidebar">
        <SidebarContext.Provider value={{ setSidebarVisible, openSection, setOpenSection }}>
        <div className="w3-bar-block">
          <Link className="w3-bar-item w3-button w3-padding-16 w3-hide-large w3-dark-grey w3-hover-black" onClick={() => w3_close()} title="close menu"><i className="fa fa-remove fa-fw"></i>  Close Menu</Link>

          {modules.includes("excavation") &&
            <>
              {excavationMenu.map((item) => {
                if (isMenuItemHidden(item.id, menuAccess)) return null;
                const Icon = LocalIcons[item.icon];
                if (item.children) {
                  const visibleChildren = item.children.filter(
                    (c) => !isMenuItemHidden(`${item.id}.${c.id}`, menuAccess)
                  );
                  if (visibleChildren.length === 0) return null;
                  return (
                    <AccordionNav
                      key={item.id}
                      linkTo={item.linkTo}
                      linkText={item.label}
                      LinkIcon={Icon}
                      accordion={item.accordion}
                    >
                      {visibleChildren.map((child) => {
                        const ChildIcon = LocalIcons[child.icon];
                        return (
                          <NavButton
                            key={child.id}
                            linkTo={child.linkTo}
                            linkText={child.label}
                            LinkIcon={ChildIcon}
                          />
                        );
                      })}
                    </AccordionNav>
                  );
                }
                return (
                  <NavButton
                    key={item.id}
                    linkTo={item.linkTo}
                    linkText={item.label}
                    LinkIcon={Icon}
                  />
                );
              })}
            </>
          }
          {modules.includes("survey") &&
            <>
              <NavButton linkTo='/' linkText='Home' LinkIcon={HomeIcon} />
              <NavButton linkTo='/surv_line' linkText='Line' LinkIcon={LineIcon} />
              <NavButton linkTo='/surv_tract' linkText='Tract' LinkIcon={TractIcon} />
              <NavButton linkTo='/surv_scape' linkText='Scape' LinkIcon={ScapeIcon} />
              <NavButton linkTo='/surv_feature' linkText='Feature' LinkIcon={FeatureIcon} />
              <NavButton linkTo='/surv_sample' linkText='Sample' LinkIcon={SampleIcon} />
              <NavButton linkTo='/surv_map' linkText='Map' LinkIcon={MapIcon} />
              <NavButton linkTo='/surv_resource' linkText='Resources' LinkIcon={ResourceIcon} />
            </>
          }
          {modules.includes("mima") &&
            <>
              <NavButton linkTo='/' linkText='About' LinkIcon={AboutIcon} />
              <NavButton linkTo='/Overview' linkText='Overview' LinkIcon={OverviewIcon} />
              <NavButton linkTo='/Documentary' linkText='Documentary' LinkIcon={DocumentaryIcon} />
              <NavButton linkTo='/Literary' linkText='Literary' LinkIcon={LiteraryIcon} />
              <NavButton linkTo='/Archaeological' linkText='Archaeological' LinkIcon={ArchIcon} />
              <NavButton linkTo='/Visual' linkText='Visual' LinkIcon={VisualIcon} />
              <NavButton linkTo='/Vocabulary/Term' linkText='Vocabulary' LinkIcon={TermIcon} />
              <NavButton linkTo='/Map' linkText='Map' LinkIcon={MapIcon} />
              { keycloak.authenticated &&
                <>
                  <NavButton linkTo='/Relationships' linkText='Relationships' LinkIcon={RelationshipIcon} />
                  <NavButton linkTo='/Media' linkText='Media' LinkIcon={MediaIcon} />
                  <NavButton linkTo='/Audit' linkText='Audit' LinkIcon={AuditIcon} />
                </>
              }
            </>
          }
          {modules.includes("excavation") &&
          <NavButton linkTo={resolveServerUrl(wikiUrl, domainName)} linkText='About' LinkIcon={AboutIcon} external />
          }
          { keycloak.authenticated && (
            <>
              {modules.includes("excavation") && userRole === 'admin' && (
                <NavButton linkTo='/Audit' linkText='Audit' LinkIcon={AuditIcon} />
              )}
              <NavButton linkTo='/Settings' linkText='Settings' LinkIcon={SettingsIcon} />
              <FormGroup
                className={`w3-bar-item w3-padding`}
                style={{ display: 'flex', alignItems: 'center' }}
                >
                <FormControlLabel
                  control={<Switch checked={editMode} onChange={toggleMode} disabled={offline} />}
                  // Offline, records that exist on the server are read-only, but
                  // new ones can still be added and edited until they sync (Phase I.2).
                  label={!offline ? 'Edit' : (offlineAuthoring ? 'Edit (offline: new records only)' : 'Edit (offline: read-only)')}
                />
              </FormGroup>
            </>
          )}
        </div>
        </SidebarContext.Provider>
      </nav>
      
      {//Overlay effect when opening sidebar on small screens
      }
      <div className="w3-overlay w3-hide-large w3-animate-opacity" onClick={() => w3_close()} style={{cursor:"pointer"}} title="close side menu" id="myOverlay">
      </div>
    </>
  );
};

// Create a named export for clarity
const Sidebar = React.memo(SidebarComponent);

export default Sidebar;
