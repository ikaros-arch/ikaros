import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';
import { iiifThumbUrl } from 'helpers/iiif';

/**
 * Shared popup body for all excavation OpenLayers maps.
 *
 * The map components keep their own OpenLayers `Overlay` and a
 * `popupRef` div as the overlay element — `MapPopup` only renders the
 * inner content. Pass `null` to the map's `popupContent` state to hide
 * the popup (the maps already do `overlayRef.current.setPosition(undefined)`
 * alongside `setPopupContent(null)`).
 *
 * Expected `popupContent` shape (all fields optional unless noted):
 *   recordType     — 'Trench' | 'Context' | 'Bag' | 'Find' | 'Topo'
 *                    | 'Project' | 'Asu' | 'Media' | 'Geometry' | 'Target'
 *   identifier     — primary label (e.g. 'T123', 'Pottery bag 7')
 *   geometryType   — 'Polygon', 'Point', 'LineString', …
 *   description    — free-text description
 *   parentChain    — array of breadcrumb strings (closest parent first)
 *   badge          — short kind/state label rendered above the title
 *                    (e.g. 'This find', 'Sibling find', 'Other trench')
 *   badgeColor     — CSS colour for the badge text
 *   navTo          — react-router path to navigate to (or null to hide
 *                    the navigation button)
 *   navLabel       — button label; falls back to 'Open record'
 *   thumbnailQuery — { table, filter, subtype } for lazy thumbnail fetch
 *                    (e.g. { table: 'list_photo_field',
 *                            filter: 'parent_context=eq.<uuid>',
 *                            subtype: 'field' })
 *
 * Props:
 *   content — the popupContent object above (required)
 *   onClose — close handler
 */

const popupStyle = {
  position: 'absolute',
  background: 'white',
  border: '1px solid #ccc',
  borderRadius: 4,
  padding: '8px 12px 10px',
  fontSize: 13,
  maxWidth: 280,
  minWidth: 180,
  boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
  pointerEvents: 'auto',
  whiteSpace: 'normal',
};

const popupCloserStyle = {
  position: 'absolute',
  top: 4,
  right: 8,
  cursor: 'pointer',
  fontWeight: 'bold',
  color: '#555',
  fontSize: 14,
  userSelect: 'none',
};

const MapPopup = ({ content, onClose }) => {
  const navigate = useNavigate();
  const domain = useStore((state) => state.env.domainName);
  const [thumb, setThumb] = useState(null);

  // Lazy-fetch a single thumbnail photo for the popup. Cancelled on
  // content swap so a slow request can't race a closed popup.
  useEffect(() => {
    setThumb(null);
    const q = content?.thumbnailQuery;
    if (!q || !q.table || !q.filter || !q.subtype) return;
    let cancelled = false;
    (async () => {
      try {
        const rows = await makeRequest(
          'get',
          `${q.table}?${q.filter}&select=filename&limit=1`,
          {},
          {},
        );
        if (cancelled) return;
        const filename = rows?.[0]?.filename;
        if (filename) setThumb(iiifThumbUrl(domain, q.subtype, filename));
      } catch {
        // Silent — popup just renders without a thumbnail.
      }
    })();
    return () => { cancelled = true; };
  }, [content?.thumbnailQuery?.table, content?.thumbnailQuery?.filter,
      content?.thumbnailQuery?.subtype, domain]);

  if (!content) return null;

  const {
    identifier,
    geometryType,
    description,
    parentChain,
    badge,
    badgeColor = '#7a5a00',
    navTo,
    navLabel = 'Open record',
  } = content;

  return (
    <div style={popupStyle}>
      <span style={popupCloserStyle} onClick={onClose}>✕</span>

      {badge && (
        <div style={{ color: badgeColor, fontStyle: 'italic', marginBottom: 4 }}>
          {badge}
        </div>
      )}

      {identifier && (
        <div style={{ fontWeight: 600, marginBottom: 2, paddingRight: 14 }}>
          {identifier}
        </div>
      )}

      {geometryType && (
        <div style={{ color: '#555', fontSize: 12, marginBottom: 4 }}>
          {geometryType}
        </div>
      )}

      {Array.isArray(parentChain) && parentChain.filter(Boolean).length > 0 && (
        <div style={{ color: '#888', fontSize: 12, marginBottom: 4 }}>
          {parentChain.filter(Boolean).join(' › ')}
        </div>
      )}

      {description && (
        <div style={{ color: '#444', marginTop: 4, marginBottom: 4 }}>
          {description}
        </div>
      )}

      {thumb && (
        <div style={{ marginTop: 6, marginBottom: 4 }}>
          <img
            src={thumb}
            alt=""
            style={{
              maxWidth: '100%',
              maxHeight: 120,
              display: 'block',
              borderRadius: 2,
            }}
          />
        </div>
      )}

      {navTo && (
        <div style={{ marginTop: 6 }}>
          <button
            type="button"
            onClick={() => navigate(navTo)}
            style={{
              cursor: 'pointer',
              padding: '4px 10px',
              fontSize: 12,
              border: '1px solid #1976d2',
              background: '#1976d2',
              color: 'white',
              borderRadius: 3,
            }}
          >
            {navLabel} →
          </button>
        </div>
      )}
    </div>
  );
};

export default MapPopup;
