import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { isMobile } from 'react-device-detect';
import Grid from '@mui/material/Grid';
import Stack from '@mui/material/Stack';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Alert from '@mui/material/Alert';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import { PENDING_FIELD } from '@/offline/provisional';
import { useDuplicateWarning } from 'hooks/useDuplicateWarning';

/**
 * Which kind of numbered record a sheet shows, from its fields, for the
 * duplicate check (Phase I.2 WP5). Null for anything else.
 */
function numberedKind(record) {
  if (!record?.uuid) return null;
  if ('bag_category' in record) return 'bag';
  if ('artefact_category' in record) return 'find';
  if ('context_type' in record && 'trench' in record) return 'context';
  return null;
}
import { CircularLoading } from 'components/layout/Loading';
import { NavLeft, NavRight } from 'components/layout/NavMenu';
import CrudButtons from 'components/buttons/DesktopCrudButtons';
import HelpLink from 'components/HelpLink';
import { useParams } from 'react-router-dom';
import { EditModeContext, useEditMode } from '@/contexts/EditModeContext';

/**
 * Context flag set by `RightStack` so that `LazySheet` and `ScrollSheet`
 * know they are stacked inside the right-hand scroll-snap container and
 * should each occupy exactly the container's height. Outside the right
 * stack (left stack, full/half page, etc.) this is `false` and the
 * components keep their original flexible sizing.
 */
const RightStackContext = createContext(false);

export const PageContent = ({ children }) => {
  const mobileStyles = {
    overflow: 'hidden',
    zIndex: 1004,
  };

  const desktopStyles = {
  };

  return (
    <div className={`row ${isMobile ? 'page-content-mobile' : ''}`} >
      {children}
    </div>
  );
};

export const HalfPage = ({ children }) => {
  return (
    <div className={`w3-col l6 w3-card-4 w3-light-grey ${isMobile ? 'fill-main-mobile' : 'fill-main'}`} >
      {children}
    </div>
  );
};

export const TwoThirdsPage = ({ children }) => {
  return (
    <div className="w3-col l8 w3-card-4 w3-light-grey fill-main" style={{overflow: "hidden"}}>
      {children}
    </div>
  );
};

export const OneThirdsPage = ({ children }) => {
  return (
    <div className="w3-col l4 w3-card-4 w3-light-grey fill-main" style={{overflow: "hidden"}}>
      {children}
    </div>
  );
};

export const FullPage = ({ children, scroll }) => {
  // Pages that contain their own scrolling regions (maps, diff viewers,
  // 3D models) need overflow:hidden so children can size to 100%.
  // Pages whose content exceeds the viewport (e.g. Settings) need
  // overflow:auto so the page itself becomes scrollable.
  return (
    <div
      className="w3-col m12 w3-card-4 w3-light-grey fill-main"
      style={{ overflow: scroll ? 'auto' : 'hidden' }}
    >
      {children}
    </div>
  );
};

export const ScrollSheet = ({ children, id, scrollable, heading, helpPage, helpAnchor, className }) => {
  const inRightStack = useContext(RightStackContext);

  // In a right stack each sheet is clamped to exactly the container
  // height (one sheet visible at a time, scroll-snap aligns it). Any
  // overflow scrolls inside the sheet via `.hidden-scrollbar`.
  const rightStackStyle = inRightStack
    ? { height: '100%', minHeight: '100%', maxHeight: '100%', scrollSnapAlign: 'start' }
    : { height: scrollable ? '100%' : undefined };

  return (
    <div
      id={id}
      className={`sheet-element hidden-scrollbar ${className || ''}`}
      style={rightStackStyle}
    >
      {heading && <SubHeading heading={heading} helpPage={helpPage} helpAnchor={helpAnchor}/>}
      <div
        style={{
          height: heading ? 'calc(100% - 48px)' : '100%',
        }}
      >
        {children}
      </div>
    </div>
  );
};

/**
 * Lazy-mount wrapper for stacked sheets in a Right or Left stack.
 *
 * Renders a lightweight placeholder occupying the full sheet height so
 * that the surrounding scroll container preserves its layout and the
 * placeholder can be the target of `scrollIntoView` from the nav menu.
 * Once the placeholder intersects (or comes within `rootMargin` of) the
 * viewport, the real children are mounted in its place. After mount the
 * children stay mounted to preserve internal state and scroll position.
 *
 * The `id` is placed on the placeholder so the nav menu's
 * `document.getElementById` lookups succeed before the children mount.
 * Once the children mount, their own inner `ScrollSheet` carries the
 * same id at the same position in the scroll stack.
 */
export const LazySheet = ({ id, children, rootMargin = '0px 0px -40% 0px' }) => {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  const inRightStack = useContext(RightStackContext);

  useEffect(() => {
    if (seen) return undefined;
    const node = ref.current;
    if (!node) return undefined;

    // Allow `scrollto()` to imperatively force-mount placeholders that
    // sit between the current scroll position and the nav target, so
    // layout settles before the scroll animation runs.
    const reveal = () => setSeen(true);
    node.addEventListener('lazysheet:reveal', reveal);

    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return () => node.removeEventListener('lazysheet:reveal', reveal);
    }

    // Find the closest scrollable ancestor so the observer measures
    // intersection against the actual scroll container instead of the
    // viewport. Without this the default root (viewport) treats every
    // off-screen-but-document-visible sheet as intersecting, defeating
    // the lazy mount.
    let scrollRoot = null;
    for (let p = node.parentElement; p; p = p.parentElement) {
      const overflowY = getComputedStyle(p).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        scrollRoot = p;
        break;
      }
    }

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some(e => e.isIntersecting)) {
          setSeen(true);
          obs.disconnect();
        }
      },
      { root: scrollRoot, rootMargin }
    );
    obs.observe(node);
    return () => {
      obs.disconnect();
      node.removeEventListener('lazysheet:reveal', reveal);
    };
  }, [seen, rootMargin]);

  if (seen) return children;
  // Placeholder must occupy the exact final height of the mounted
  // sheet, otherwise scroll positions shift when the real content
  // replaces it. In a right stack that's the container height (100%);
  // elsewhere we fall back to a viewport-sized placeholder.
  const placeholderStyle = inRightStack
    ? { height: '100%', minHeight: '100%', maxHeight: '100%', scrollSnapAlign: 'start' }
    : { minHeight: '100vh', height: '100%' };
  return (
    <div
      ref={ref}
      id={id}
      data-lazysheet="placeholder"
      className="sheet-element hidden-scrollbar"
      style={placeholderStyle}
    />
  );
};

export const RightStack = ({ children, currData, menuItems, OverviewComp, readOnly = false }) => {
  if (!currData) {
    return (
      <div className={isMobile ? "fill-main-mobile hidden-scrollbar" : "fill-main"} >
        {OverviewComp && 
          <OverviewComp />
        }
      </div>
    );
  }

  // Each child sheet is clamped to 100% of this container's height
  // (see ScrollSheet / LazySheet via RightStackContext). Scroll-snap
  // with proximity keeps navigation crisp without trapping users
  // mid-sheet when content overflows.
  return (
    <RightStackContext.Provider value={true}>
      <EditModeContext.Provider value={!readOnly}>
        <div
          className={`right-stack ${isMobile ? "fill-main-mobile hidden-scrollbar" : "fill-main"}`}
        >
          {children}
          {menuItems &&
            <NavRight menuItems={menuItems} />
          }
        </div>
      </EditModeContext.Provider>
    </RightStackContext.Provider>
  );
};

/** `canCreate`: offer New even when `readOnly` (see LeftStack). */
export const OverviewSheet = ({ children, NewComp, loading, readOnly, canCreate }) => {

  return (
    <div className={isMobile ? "sheet-container hidden-scrollbar" : "fill-main"} >
      {loading ?
      <CircularLoading /> :
      <>
        {(!readOnly || (canCreate && NewComp)) && (
          <CrudButtons
            rowSelected={false}
            NewComp={NewComp}
          />
        )}
        <div className="fill-most" >
          <EditModeContext.Provider value={!readOnly}>
            {children}
          </EditModeContext.Provider>
        </div>
      </>
    }
    </div>
  );
};

/**
 * `canCreate` (from `useMenuAccess`): may the user create records here even
 * though this page is read-only? Offline that is true for the types the
 * outbox can create (Phase I.2), so New stays available — on the overview,
 * and as a New-only bar on a read-only record. Online it equals !readOnly.
 */
export const LeftStack = ({ children, currData, menuItems, NewComp, OverviewComp, loading, readOnly, canCreate = false }) => {
  const { id } = useParams();
  // On the record itself, not only in the create form: a clash found after a
  // sync, or one that predates the app, shows where the number is fixed.
  const duplicateMessage = useDuplicateWarning(numberedKind(currData), currData);
  // A read-only sheet has no editTable, so a plain New would do nothing:
  // only offer it when there is a NewComp to do the creating.
  const offerNew = !readOnly || (canCreate && NewComp);

  if(!currData){
    return (
      <OverviewSheet
        NewComp={offerNew ? NewComp : undefined}
        loading={loading && !!id}
        readOnly={readOnly}
        canCreate={canCreate}
      >
        {OverviewComp && 
          <OverviewComp />
        }
      </OverviewSheet>
    );
  }
  return (
    <EditModeContext.Provider value={!readOnly}>
      <div className={isMobile ? "sheet-container hidden-scrollbar" : "fill-most"}>
        {duplicateMessage && (
          <Alert severity="warning" sx={{ m: 1 }}>
            {duplicateMessage} Check the number.
          </Alert>
        )}
        {currData?.[PENDING_FIELD] && (
          // Phase I.2, WP6: recorded on this device, not on the server yet.
          <Alert severity="info" icon={<CloudUploadIcon fontSize="inherit" />} sx={{ m: 1 }}>
            Not yet synced — saved on this device, and sent with the next sync.
          </Alert>
        )}
        {readOnly
          ? React.Children.map(children, (child) =>
              React.isValidElement(child)
                ? React.cloneElement(child, { rolling: true })
                : child
            )
          : children}
      </div>
      {!readOnly && (
        <CrudButtons rowSelected={true} NewComp={NewComp} />
      )}
      {readOnly && canCreate && NewComp && (
        <CrudButtons newOnly NewComp={NewComp} />
      )}
      {menuItems &&
        <NavLeft menuItems={menuItems} />
      }
    </EditModeContext.Provider>
  );
};

export const ViewStack = ({ children, currData, menuItems, OverviewComp, right }) => {
  if (!currData) {
    return (
      <div className={isMobile ? "fill-main-mobile hidden-scrollbar" : "fill-view"} >
        {OverviewComp && 
          <OverviewComp />
        }
      </div>
    );
  }

  return (
    <div className={"rolling-element hidden-scrollbar"} >
      {children}
      {menuItems && (
        right ?
          <NavRight menuItems={menuItems} /> :
          <NavLeft menuItems={menuItems} />
      )}
    </div>
  );
};

export const DataEntry = ({ children, id, rolling }) => {
  const editMode = useEditMode();
  const stackedSx = !editMode
    ? {
        '& > .MuiGrid-root': {
          flexBasis: '100%',
          maxWidth: '100%',
          width: '100%',
        },
      }
    : undefined;
  return (
    <div id={id} className={`hidden-scrollbar ${rolling ? 'rolling-element' : 'sheet-element'}`} >
      <Grid
        container
        spacing={2}
        sx={[{
          paddingBottom: 2
        }, ...(Array.isArray(stackedSx) ? stackedSx : [stackedSx])]}>
        {children}
      </Grid>
    </div>
  );
};

export const DataSubEntry = ({ children, heading, helpPage, helpAnchor }) => {
  const editMode = useEditMode();
  const stackedSx = !editMode
    ? {
        '& > .MuiGrid-root': {
          flexBasis: '100%',
          maxWidth: '100%',
          width: '100%',
        },
      }
    : undefined;
  return (
    <Grid size={{ xs:12 }}>
      <Paper elevation={1} sx={{ width: '100%' }}>
        <Grid
          container
          spacing={1}
          sx={[{
            padding: 1
          }, ...(Array.isArray(stackedSx) ? stackedSx : [stackedSx])]}>
          {heading &&
            <SubHeading heading={heading} helpPage={helpPage} helpAnchor={helpAnchor}/>
          }
          {children}
        </Grid>
      </Paper>
    </Grid>
  );
};

export const DataView = ({ children, id, rolling }) => {
  return (
    <div id={id} className={`hidden-scrollbar ${rolling ? 'rolling-element' : 'sheet-element'}`} >
      <Stack spacing={2} sx={{
        paddingBottom: 2
      }}>
        {children}
      </Stack>
    </div>
  );
};

export const DataSubView = ({ children, heading, helpPage, helpAnchor }) => {
  return (
    <Paper elevation={1} sx={{ width: '100%', p: 2 }}>
      {heading &&
        <SubHeading heading={heading} helpPage={helpPage} helpAnchor={helpAnchor}/>
      }
      <Stack
        direction="row"
        sx={{
          justifyContent: "flex-start",
          flexWrap: 'wrap',
          gap: 2,
          pt: 0,
          }}
        >
        {children}
      </Stack>
    </Paper>
  );
};

export const NewDataEntry = ({ children, heading, helpPage, helpAnchor }) => {
  return (
    <Grid size={{ xs:12, lg: 6 }}>
      <Paper elevation={1} sx={{ width: '100%' }}>
        <Grid container spacing={1} sx={{
          padding: 2
        }}>
          {heading &&
            <SubHeading heading={heading} helpPage={helpPage} helpAnchor={helpAnchor}/>
          }
          {children}
        </Grid>
      </Paper>
    </Grid>
  );
};

export const SubHeading = ({ heading, helpPage, helpAnchor }) => {
  return (
    <Grid size={{ xs: 12 }} sx={{ pt: 1 }}>
      <Typography
        variant="h5"
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
      >
        {heading}
        {helpPage && (
          <HelpLink
            page={helpPage}
            anchor={helpAnchor}
            sx={{ ml: 0.25 }}
          />
        )}
      </Typography>
    </Grid>
  );
}