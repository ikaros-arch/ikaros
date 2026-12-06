import React, { useState, useEffect } from 'react';
import { isTablet, isMobile } from 'react-device-detect';
import PropTypes from 'prop-types';
import { blueGrey } from '@mui/material/colors';
import SpeedDial from '@mui/material/SpeedDial';
import SpeedDialIcon from '@mui/material/SpeedDialIcon';
import SpeedDialAction from '@mui/material/SpeedDialAction';
import Tooltip from '@mui/material/Tooltip';
import { scrollto } from 'helpers/navHelpers';
import { useStore } from '@/stores/store';
import {
  MeasureIcon,
  RelationshipIcon,
  MapIcon,
  AuditIcon,
  DescriptionIcon,
  SpecialistIcon,
  ContextInfoIcon,
  ShapeIcon,
  ContextIcon,
  ASUIcon,
  AnalysisIcon,
  BagIcon,
  VesselIcon,
  FindIcon,
  PotteryIcon,
  InterpretationIcon,
  ChartsIcon,
  ApothikiIcon,
} from 'components/LocalIcons';
import { Icon } from 'leaflet';

/**
 * NavMenu Component
 *
 * A reusable navigation component that displays a series of menu items.
 * Each menu item includes an icon and a target for scrolling.
 * The component renders with different sizes based on touch capability.
 *
 * @param {Object} props
 * @param {Array} props.menuItems - An array of objects representing menu items.
 * @param {string} [props.menuItems[].iconClass] - The CSS class for the icon.
 * @param {React.Component} [props.menuItems[].Icon] - The Icon component.
 * @param {string} props.menuItems[].scrollTarget - The target section to scroll to when clicked.
 * @param {string} [props.additionalClasses] - Additional CSS classes for the outer div.
 *
 * @returns {JSX.Element} The rendered navigation component.
 *
 * @example
 * // Example usage:
 *  
 * const menuItems = [
 *   { iconClass: 'fa fa-info-circle fa-fw', scrollTarget: 'info', onClick: customFunction },
 *   { Icon: SomeMuiIcon, scrollTarget: 'translation', onClick: customFunction },
 *   { iconClass: 'fa fa-comment fa-fw', scrollTarget: 'commentary', onClick: customFunction }
 * ];
 *
 * <NavMenu menuItems={menuItems} additionalClasses="leftMenu" />
 */
export const NavMenu = ({ menuItems: baseMenuItems, additionalClasses }) => { 
  const modules = useStore.getState().modules;
  const [open, setOpen] = useState(false);
  const [menuItems, setMenuItems] = useState(baseMenuItems);
  const editMode = useStore(state => state.editMode);

  const handleOpen = () => setOpen(true);
  const handleClose = () => setOpen(false);

  let sizeClass = 'mouseMenu';
  let tooltipFontSize = '1em';
  let iconSize = 32;
  if (isTablet || (modules && modules.includes("mima"))) {
    sizeClass = 'touchMenu';
    tooltipFontSize = '1.5em';
    iconSize= 48;
  }

  const getItemStyle = (disabled) => ({
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.45 : 1,
    padding: '10px 0',
  });

  // When not in edit mode, disable items whose target element is absent.
  // Earlier this used a MutationObserver on document.body which fired on
  // every DOM change (table updates, map redraws, popovers) and caused
  // setMenuItems on every mutation — a massive re-render cost. The
  // scroll targets only ever appear/disappear when the parent sheet
  // re-renders, so a single rAF-deferred check is enough.
  useEffect(() => {
    if (editMode) {
      setMenuItems(baseMenuItems);
      return;
    }
    let cancelled = false;
    const recompute = () => {
      if (cancelled) return;
      setMenuItems(baseMenuItems.map(item => ({
        ...item,
        disabled: (!item.onClick && !document.getElementById(item.scrollTarget))
      })));
    };
    // Defer one frame so children of the sheet tree get a chance to mount.
    const rafId = requestAnimationFrame(recompute);
    return () => { cancelled = true; cancelAnimationFrame(rafId); };
  }, [editMode, baseMenuItems]);

  if (isMobile) {
    return (
      <SpeedDial
        ariaLabel="Mobile menu"
        sx={{
          position: 'fixed',
          bottom: 8,
          right: additionalClasses === 'leftMenu' ? 'auto' : 8,
          left: additionalClasses === 'leftMenu' ? 8 : 'auto',
          zIndex: 1195
        }}
        FabProps={{
          sx: {
            bgcolor: blueGrey[500],
            '&:hover': { bgcolor: blueGrey[600] }
          }
        }}
        icon={<SpeedDialIcon />}
        onClose={handleClose}
        onOpen={handleOpen}
        open={open}
      >
        {menuItems.map((item, index) => (
          <SpeedDialAction
            key={index}
            icon={item.Icon ? <item.Icon /> : <span className={item.iconClass} />}
            slotProps={{
              tooltip: {
                title: item.title,
                open: true,
                placement: additionalClasses === 'leftMenu' ? 'right' : 'left',
              },
              fab: { disabled: item.disabled, 'aria-disabled': item.disabled },
            }}
            onClick={() => {
              if (item.disabled) return;
              item.onClick ? item.onClick() : scrollto(item.scrollTarget);
            }}
          />
        ))}
      </SpeedDial>
    );
  }

  return (
    <div className={`${additionalClasses} ${sizeClass} w3-center w3-dark-grey`}>
      {menuItems.map((item, index) => (
        <Tooltip
          key={index}
            placement={additionalClasses === 'leftMenu' ? "right" : "left" }
            title={<span style={{ fontSize: tooltipFontSize }}>{item.title}</span>}
            enterTouchDelay={0}
            leaveTouchDelay={750}
            arrow
        >
          <span
            className={`${sizeClass} w3-transparent w3-hover-shadow`}
            aria-disabled={item.disabled ? 'true' : 'false'}
            onClick={() => {
              if (item.disabled) return;
              item.onClick ? item.onClick() : scrollto(item.scrollTarget);
            }}
            style={getItemStyle(item.disabled)}
          >
            {item.Icon ? <item.Icon size={iconSize} /> : <span className={`${item.iconClass} ${sizeClass}`} />}
          </span>
        </Tooltip>
      ))}
    </div>
  );
};

NavMenu.propTypes = {
  menuItems: PropTypes.arrayOf(
    PropTypes.shape({
      iconClass: PropTypes.string,
      Icon: PropTypes.elementType,
      scrollTarget: PropTypes.string,
      onClick: PropTypes.func,
      title: PropTypes.string.isRequired,
      disabled: PropTypes.bool,
    })
  ).isRequired,
  additionalClasses: PropTypes.string,
};

export const NavLeft = ({ menuItems }) => {
  return (
    <NavMenu menuItems={menuItems} additionalClasses="leftMenu" />
  );
};
  
export const NavRight = ({ menuItems }) => {
  return (
    <NavMenu menuItems={menuItems} additionalClasses="w3-display-right w3-margin rightMenu" />
  );
};

export const menuDefs = {
  map: { Icon: MapIcon, scrollTarget: 'map', title: 'Map' },
  rel: { Icon: RelationshipIcon, scrollTarget: 'rel', title: 'Relationships' },
  asu: { Icon: ASUIcon, scrollTarget: 'asu', title: 'ASUs' },
  images: { iconClass: 'fa fa-picture-o fa-fw', scrollTarget: 'images', title: 'Images' },
  charts: { Icon: ChartsIcon, scrollTarget: 'charts', title: 'Charts' },
  biblio: { iconClass: 'fa fa-book fa-fw', scrollTarget: 'biblio', title: 'Bibliography' },
  documents: { iconClass: 'fa fa-file-text-o fa-fw', scrollTarget: 'documents', title: 'Documents' },
  links: { iconClass: 'fa fa-link fa-fw', scrollTarget: 'links', title: 'Links' },
  audit: { Icon: AuditIcon, scrollTarget: 'audit', title: 'Audit' },
  storage: { Icon: ApothikiIcon, scrollTarget: 'storage', title: 'Apothiki' },
  table: { iconClass: 'fa fa-list fa-fw', scrollTarget: 'table', title: 'List' },
  contexts: { Icon: ContextIcon, scrollTarget: 'contextlist', title: 'Contexts' },
  bags: { Icon: BagIcon, scrollTarget: 'baglist', title: 'Bags' },
  trenches: { iconClass: 'fa fa-list fa-fw', scrollTarget: 'trenchlist', title: 'Trenches' },
  vessels: { Icon: VesselIcon, scrollTarget: 'vessellist', title: 'Vessels' },
  members: { Icon: PotteryIcon, scrollTarget: 'members', title: 'Members' },
  finds: { Icon: FindIcon, scrollTarget: 'findlist', title: 'Finds' },
  sherds: { Icon: PotteryIcon, scrollTarget: 'sherdlist', title: 'Sherds' },
  threed: { iconClass: 'fa fa-cube fa-fw', scrollTarget: 'threed', title: '3d' },
  cesium3d: { iconClass: 'fa fa-globe fa-fw', scrollTarget: 'cesium3d', title: '3D Map' },
  rasters: { iconClass: 'fa fa-map-o fa-fw', scrollTarget: 'rasters', title: 'Rasters' },
  targets: { iconClass: 'fa fa-crosshairs fa-fw', scrollTarget: 'targets', title: 'Targets' },
  viewer: { iconClass: 'fa fa-link fa-fw', scrollTarget: 'viewer', title: 'Viewer' },

  records: { iconClass: 'fa fa-list fa-fw', scrollTarget: 'records', title: 'Linked records' },
  orcid: { iconClass: 'fa fa-link fa-fw', scrollTarget: 'orcid', title: 'ORCID' },
  contextinfo: {Icon: ContextInfoIcon, scrollTarget: 'contextinfo', title: 'Contextual info' },
  baginfo: {Icon: ContextInfoIcon, scrollTarget: 'baginfo', title: 'General bag info' },
  objectinfo: {Icon: ContextInfoIcon, scrollTarget: 'objectinfo', title: 'General object info' },
  gendesc: { Icon: DescriptionIcon, scrollTarget: 'gendesc', title: 'General description' },
  spesdesc: { Icon: SpecialistIcon, scrollTarget: 'spesdesc',  title: 'Specialist description' },
  physdesc: { Icon: MeasureIcon, scrollTarget: 'physdesc',  title: 'Physical description' },
  interpretation: { Icon: InterpretationIcon, scrollTarget: 'interpretation', title: 'Interpretation' },
  shape: { Icon: ShapeIcon, scrollTarget: 'shape', title: 'Shape' },
  bagdetails: { Icon: SpecialistIcon, scrollTarget: 'bagdetails',  title: 'Type-specific details' },
  objectanalysis: { Icon: AnalysisIcon, scrollTarget: 'objectanalysis',  title: 'Object analysis' },
  mediainfo: { iconClass: 'fa fa-picture-o fa-fw', scrollTarget: 'mediainfo', title: 'Media information' },
  photodetails: { Icon: SpecialistIcon, scrollTarget: 'photodetails',  title: 'Photo details' },

  viewmap: { iconClass: 'fa fa-map-o fa-fw', scrollTarget: 'viewmap', title: 'Map' },
  info: { iconClass: 'fa fa-info-circle fa-fw', scrollTarget: 'info', title: 'Basic information' },
  commentary: { iconClass: 'fa fa-comment fa-fw', scrollTarget: 'commentary', title: 'Commentary' },
  translation: { iconClass: 'fa fa-language fa-fw', scrollTarget: 'translation', title: 'Translation' },
  original: { iconClass: 'fa fa-align-center fa-fw', scrollTarget: 'original', title: 'Original Text' },
  copyright: { iconClass: 'fa fa-copyright fa-fw', scrollTarget: 'copyright', title: 'Copyright' },
  form: { iconClass: 'fa fa-pencil-square-o fa-fw', scrollTarget: 'form', title: 'Edit' },
};
