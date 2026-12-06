import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';


// Visual treatment for nested (submenu) items: a small left indent and a
// slightly darker background, so submenu items are clearly distinct from
// top-level menu items.
const NESTED_STYLE = {
  paddingLeft: '32px',
  backgroundColor: '#ececec',
};

// Context shared by the Sidebar with every NavButton/AccordionNav inside
// it. Defaults are no-ops so NavButton stays usable outside a Sidebar
// (e.g. in a test).
//
// `openSection` / `setOpenSection` lift the "which accordion is open"
// state up so only one submenu can be expanded at a time. Sections are
// keyed by their `linkTo` path.
export const SidebarContext = React.createContext({
  setSidebarVisible: () => {},
  openSection: null,
  setOpenSection: () => {},
});


export const NavButton = ({ linkTo, linkText, LinkIcon, accordion, nested, external }) => {
  const { setSidebarVisible } = React.useContext(SidebarContext);

  const content = (
    <>
      <div style={{ width: '24px', display: 'flex', justifyContent: 'center' }}>
        <LinkIcon />
      </div>
      <span style={{ flex: 1, marginLeft: '8px' }}>{linkText}</span>
      {accordion && <i className="fa fa-caret-down fa-fw" style={{ marginLeft: 'auto' }}></i>}
    </>
  );

  // Another app on the same host (the wiki) is not a router route: a NavLink
  // would render the SPA's 404 for it.
  if (external) {
    return (
      <a
        href={linkTo}
        target="_blank"
        rel="noopener noreferrer"
        className="w3-bar-item w3-button w3-padding"
        style={{ display: 'flex', alignItems: 'center', ...(nested ? NESTED_STYLE : null) }}
        onClick={() => setSidebarVisible(false)}
      >
        {content}
      </a>
    );
  }

  return (
    <NavLink
      to={linkTo}
      className={
        ({ isActive }) => `w3-bar-item w3-button w3-padding ${isActive ? 'w3-blue' : ''}`
      }
      style={{
        display: 'flex',
        alignItems: 'center',
        ...(nested ? NESTED_STYLE : null),
      }}
      onClick={() => {
        // Auto-close the sidebar after navigating, so the user lands
        // straight on the page on small screens. Harmless on desktop
        // where the sidebar is statically visible via CSS.
        setSidebarVisible(false);
      }}
    >
      {content}
    </NavLink>
  );
};

export const AccordionNav = ({ linkTo, linkText, LinkIcon, children }) => {
  const location = useLocation();
  const { setSidebarVisible, openSection, setOpenSection } =
    React.useContext(SidebarContext);

  const isUnderParent = location.pathname.startsWith(linkTo);
  const open = openSection === linkTo;

  // Auto-expand whenever the user navigates into this section, so the
  // active page is always visible in its parent submenu.
  React.useEffect(() => {
    if (isUnderParent) setOpenSection(linkTo);
  }, [isUnderParent, linkTo, setOpenSection]);

  // Animate the submenu height. We keep the children mounted while
  // closed so the close transition runs; childCount * 48px is a safe
  // upper bound for the open height (rows are ~44–48px tall under the
  // current w3-padding).
  const childCount = React.Children.count(children);
  const submenuStyle = {
    overflow: 'hidden',
    maxHeight: open ? `${childCount * 48}px` : '0px',
    transition: 'max-height 250ms ease',
  };

  // Match the caret button's tint to the parent NavLink so the row
  // reads as a single unit when the section route is active.
  const caretButtonClass = `w3-button w3-padding ${
    isUnderParent ? 'w3-blue' : ''
  }`;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'stretch' }}>
        <NavLink
          to={linkTo}
          className={
            ({ isActive }) => `w3-bar-item w3-button w3-padding ${isActive ? 'w3-blue' : ''}`
          }
          style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}
          onClick={() => setSidebarVisible(false)}
        >
          <div style={{ width: '24px', display: 'flex', justifyContent: 'center' }}>
            <LinkIcon />
          </div>
          <span style={{ flex: 1, marginLeft: '8px' }}>{linkText}</span>
        </NavLink>
        <button
          type="button"
          className={caretButtonClass}
          aria-expanded={open}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${linkText} submenu`}
          onClick={() => setOpenSection(open ? null : linkTo)}
          style={{ border: 'none', cursor: 'pointer' }}
        >
          <i className={`fa fa-caret-${open ? 'up' : 'down'} fa-fw`}></i>
        </button>
      </div>
      <div style={submenuStyle}>
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(child, { nested: true })
            : child
        )}
      </div>
    </>
  );
};
