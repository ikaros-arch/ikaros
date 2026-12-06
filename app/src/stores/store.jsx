// store.js
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { openDB } from 'idb';
import { EMPTY_PRINTER_SETTINGS, withPrinterSetting } from 'helpers/printerSettings';

// IndexedDB storage adapter for Zustand
function createIndexedDBStorage(dbName = 'ikaros-store', storeName = 'zustand') {
  return {
    getItem: async (name) => {
      const db = await openDB(dbName, 1, {
        upgrade(db) {
          db.createObjectStore(storeName);
        },
      });
      const value = await db.get(storeName, name);
      return value === undefined ? null : value;
    },
    setItem: async (name, value) => {
      const db = await openDB(dbName, 1, {
        upgrade(db) {
          db.createObjectStore(storeName);
        },
      });
      try {
        // Ensure only serializable data is stored (must be a string)
        const toStore = typeof value === 'string' ? value : JSON.stringify(value);
        await db.put(storeName, toStore, name);
      } catch (err) {
        console.error('IndexedDB setItem error:', err);
      }
    },
    removeItem: async (name) => {
      const db = await openDB(dbName, 1, {
        upgrade(db) {
          db.createObjectStore(storeName);
        },
      });
      await db.delete(storeName, name);
    },
  };
}

/**
 * Server data that must NOT be persisted alongside the UI state.
 *
 * These keys are copies of `api.*` views that `hooks/getData.js` reloads on
 * every page load. Persisting them to IndexedDB made a third copy of data
 * that already exists on the server and, on a native device, in the SQLite
 * mirror — and unlike the mirror this one had no freshness mechanism at all:
 * nothing expired it, no sync refreshed it, and it outlived reloads. It is
 * left over from an earlier attempt at an offline store, superseded by
 * `offline/` in Phase I.1.
 *
 * It was not merely redundant. A persisted copy with no way to refresh is how
 * a stale `userSettings.menuAccess` kept "Add Bag" greyed out across reloads
 * for days (2026-10-05) — the data keys below are the same hazard, just with
 * less visible symptoms. `list_finds_lookup` alone is 16,003 rows, about
 * 3.8 MB, duplicated for nothing.
 *
 * Dropping them is safe because nothing reads them before `getData` runs:
 * offline on a device that resolves to the mirror (`offline/offlineFallback`),
 * online from the API, and a browser with no network has no offline support
 * either way. `termTypes` is derived from `terms`, so it goes too.
 *
 * Session and UI state — `activeActor`, `userSettings`, `userRole`,
 * `editMode`, `env`, the scope selection — deliberately stays persisted. It
 * is not a copy of a view, and a cold start needs it before any fetch
 * resolves. Phase I.4 is where server data moves to a query layer properly;
 * this is just the part that was pure cost.
 */
const NOT_PERSISTED = new Set([
  'terms', 'termTypes', 'contexts', 'ASUs', 'projects', 'areas', 'trenches',
  'phases', 'relations', 'finds', 'equipment', 'actors',
  // Derived from connectivity at runtime; a stale `true` must never survive a restart.
  'offlineAuthoring',
]);

if (!import.meta.env.VITE_DOMAIN) {
  console.error('VITE_DOMAIN is not set: uploads, media and offline sync will fail. Set IKAROS_DOMAIN in .env and rebuild.');
}

export const useStore = create(
  persist(
    (set) => ({
      // Modules to include
      modules: JSON.parse(import.meta.env.VITE_MODULES),
      setModules: (array) => set({ modules: array }),
      // environmental variables
      env: {
        // Bare host ("ikaros.example.org"); a scheme in the .env is tolerated
        // and stripped, since every use site prepends https:// itself. No
        // fallback: a missing VITE_DOMAIN must not quietly point the app at
        // another deployment (#117).
        domainName: (import.meta.env.VITE_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/+$/, ''),
        apiEndpoint: import.meta.env.VITE_DB_API,
        isOnline: import.meta.env.VITE_ONLINE === 'true',
        anonAccess: import.meta.env.VITE_ANONYMOUS_ACCESS === 'true', // Convert string to boolean
        appTitle: import.meta.env.VITE_TITLE,
        kcUrl: import.meta.env.VITE_KC_URL,
        kcRealm: import.meta.env.VITE_KC_REALM,
        kcClient: import.meta.env.VITE_KC_CLIENT,
        // Keycloak client whose roles the DATABASE enforces. PostgREST
        // reads the PG role from `resource_access.<kcRoleClient>.roles[0]`
        // (PGRST_ROLE_CLAIM_KEY, default client `ikaros`). This can differ
        // from the login client (`kcClient`), so the frontend must derive
        // its effective role from here to stay in sync with the DB.
        kcRoleClient: import.meta.env.VITE_KC_ROLE_CLIENT || 'ikaros',
        // Base URL of the OtterWiki documentation site. Used by the
        // reusable <HelpLink> component to deep-link into help pages.
        wikiUrl: import.meta.env.VITE_WIKI_URL || '/wiki',
        // Where the Niimbot companion (ikaros-niim) is served. Bag-label
        // printing deep-links to it with a finished label in the URL; it owns
        // the Bluetooth, we own the label design. Same-origin by default so
        // the browser path needs no configuration.
        //
        // This URL reaches the *browser* companion only. iOS has no Web
        // Bluetooth, so an iPad following it lands on a page that can't print.
        // Routing iPads to the native app needs either an explicit
        // `niimbot://` link (the app's registered scheme) or a universal link
        // — and only the latter can take over an https URL, which is why it
        // needs the Associated Domains entitlement. See plan.md Phase 4.
        niimprintUrl: import.meta.env.VITE_NIIMPRINT_URL || '/niimprint/',
        // Who users without a database role should contact (LoginMessage).
        // Per deployment, so no name or address lives in the code (#117).
        accessContactName: import.meta.env.VITE_ACCESS_CONTACT_NAME || '',
        accessContactEmail: import.meta.env.VITE_ACCESS_CONTACT_EMAIL || '',
        modules: JSON.parse(import.meta.env.VITE_MODULES),
        googleAnalyticsId: import.meta.env.VITE_GOOGLE_ANALYTICS_ID
      },
      setEnv: (envvar) => set({ env: envvar }),
      // Edit or view mode
      editMode: true,
      setEditMode: (bool) => set({ editMode: bool }),
      // Offline, `editMode` is locked off (offline/editLock.js). This says
      // whether the user *would* be editing — online, with their Edit switch
      // on — which is what lets them still create records offline and edit
      // the ones they created (Phase I.2). Set by App.jsx alongside the lock.
      offlineAuthoring: false,
      setOfflineAuthoring: (bool) => set({ offlineAuthoring: bool }),
      // Number clashes found after a sync (Phase I.2 WP5): records this device
      // sent that share a number with one made elsewhere. Persisted, so they
      // outlast the pop-up and a restart, until the user dismisses them.
      syncNotices: [],
      addSyncNotices: (notices) => set((state) => ({
        syncNotices: [
          ...state.syncNotices.filter((n) => !notices.some((m) => m.uuid === n.uuid)),
          ...notices,
        ],
      })),
      dismissSyncNotice: (uuid) => set((state) => ({
        syncNotices: state.syncNotices.filter((n) => n.uuid !== uuid),
      })),
      // CRUD button action trigger
      buttonAction: {
        "new": false,
        "save": false,
        "revert": false,
        "delete": false 
      },
      setButtonAction: (action) => set({ buttonAction: action }),
      // Selected row in main window table tab
      selectedRowUUID: null,
      setSelectedRowUUID: (uuid) => set({ selectedRowUUID: uuid }),
      // Keep the filtered rows for the main table
      filteredRows: [],
      setFilteredRows: (data) => set({ filteredRows: data }),
      // Keep the selected row for the main table
      selRow: null,
      setSelRow: (data) => set({ selRow: data }),
      // TableDrawer open options  
      tableOpen: false,
      setTableOpen: (bool) => set({ tableOpen: bool }),
      // Get logged in actor info
      activeActor: null,
      setActiveActor: (data) => set({ activeActor: data }),
      // States for static lookup data
      popData: false,
      setPopData: (bool) => set({ popData: bool }),
      // State of the Snackbar 
      snackbarOpen: false,
      setSnackbarOpen: (isOpen) => set({ snackbarOpen: isOpen }),
      snackbarData: {
        "actionType": "",
        "messageType": "",
        "messageText": "" 
      },
      setSnackbarData: (data) => set({ snackbarData: data }),
      // Niimbot label-printer settings for THIS device (persisted): print-task
      // override, physical label size, density, generically or per printer
      // model. Resolved into one print job by helpers/printerSettings.js.
      printerSettings: { ...EMPTY_PRINTER_SETTINGS },
      setPrinterSetting: (key, value, model = null) =>
        set((state) => ({ printerSettings: withPrinterSetting(state.printerSettings, key, value, model) })),
      resetPrinterSettings: () => set({ printerSettings: { ...EMPTY_PRINTER_SETTINGS } }),
      // Which GNSS transport this device uses ('ws' | 'ble' | 'tcp'), chosen on
      // the Settings page and persisted. null = let src/gps/sources.js pick.
      gpsSourceId: null,
      setGpsSourceId: (id) => set({ gpsSourceId: id }),
      // Receiver address for the TCP source (Emlid Flow → Position streaming → TCP).
      gpsTcpTarget: { host: '', port: 9001 },
      setGpsTcpTarget: (target) => set((state) => ({ gpsTcpTarget: { ...state.gpsTcpTarget, ...target } })),
      // Table filter/sort model, keyed by listTable string, so state
      // doesn't leak between different tables/pages. Populated by
      // SelectTable and PaginatedViewTable (components/layout/Table.jsx).
      tableViewFilters: {},
      setTableViewFilter: (key, model) =>
        set((state) => ({ tableViewFilters: { ...state.tableViewFilters, [key]: model } })),
      tableViewSorts: {},
      setTableViewSort: (key, model) =>
        set((state) => ({ tableViewSorts: { ...state.tableViewSorts, [key]: model } })),
      // Full ordered id array for a listTable, published by SelectTable
      // (non-paginated tables) whenever its drawer is open. Consumed by
      // useRecordNav for free/instant Prev-Next on those pages.
      tableViewOrder: {},
      setTableViewOrder: (key, ids) =>
        set((state) => ({ tableViewOrder: { ...state.tableViewOrder, [key]: ids } })),
      // Currently-loaded page's ordered ids for a listTable, published by
      // PaginatedViewTable. Consumed by useRecordNav to serve Prev/Next
      // from the already-loaded page without an extra request.
      tableViewPage: {},
      setTableViewPage: (key, page) =>
        set((state) => ({ tableViewPage: { ...state.tableViewPage, [key]: page } })),

      //Module specific store (to be separated into a different stores)
      userRole: null,
      setUserRole: (data) => set({ userRole: data }),
      userSettings: {},
      setUserSettings: (data) => set({ userSettings: data }),
      currUuid: null,
      setCurrUuid: (data) => set({ currUuid: data }),
      currEntryId: null,
      setCurrEntryId: (data) => set({ currEntryId: data }),
      termTypes: [],
      setTermTypes: (data) => set({ termTypes: data }),
      terms: {},
      setTerms: (data) => set({ terms: data }),
      recordLookup: [],
      setRecordLookup: (data) => set({ recordLookup: data }),
      mediaTypes: [],
      setMediaTypes: (data) => set({ mediaTypes: data }), 
      vocabType: 'term',
      setVocabType: (data) => set({ vocabType: data }),
      places: {},
      setPlaces: (data) => set({ places: data }),
      chronology: {},
      setChronology: (data) => set({ chronology: data }),
      actors: [],
      setActors: (data) => set({ actors: data }),
      currActor: null,
      setCurrActor: (data) => set({ currActor: data }),
      currChronology: null,
      setCurrChronology: (data) => set({ currChronology: data }),
      currPlace: null,
      setCurrPlace: (data) => set({ currPlace: data }),  
      currTerm: null,
      setCurrTerm: (data) => set({ currTerm: data }),
      currMedia: null,
      setCurrMedia: (data) => set({ currMedia: data }),
      currAudit: null,
      setCurrAudit: (data) => set({ currAudit: data }),
      // MIMA
      mimaMeta: {},
      setMimaMeta: (data) => set({ mimaMeta: data }),
      currDoc: null,
      setCurrDoc: (data) => set({ currDoc: data }),
      currLit: null,
      setCurrLit: (data) => set({ currLit: data }),
      currArch: null,
      setCurrArch: (data) => set({ currArch: data }),
      currViz: null,
      setCurrViz: (data) => set({ currViz: data }),

      // Pottery analysis states
      bulkPotteryData: [],
      setBulkPotteryData: (data) => set({ bulkPotteryData: data }),
      bulkSherdObjects: [],
      setBulkSherdObjects: (data) =>
        set((state) => {
          if (typeof data === 'function') {
            const result = data(state.bulkSherdObjects);
            return { bulkSherdObjects: Array.isArray(result) ? result : [] };
          }
          return { bulkSherdObjects: Array.isArray(data) ? data : [] };
        }),
      bulkInputValues: {
        currentFabric: '',
        currentSubFabric: {},
        currentShape: {},
        currentDecoration: {},
        sherdCount: {},
      },
      setBulkInputValues: (data) => set({ bulkInputValues: data }),

      // Excavation
      phases: [],
      setPhases: (data) => set({ phases: data }),
      relations: [],
      setRelations: (data) => set({ relations: data }),
      equipment: [],
      setEquipment: (data) => set({ equipment: data }),
      contexts: [],
      setContexts: (data) => set({ contexts: data }),
      ASUs: [],
      setASUs: (data) => set({ ASUs: data }),
      areas: [],
      setAreas: (data) => set({ areas: data }),
      trenches: [],
      setTrenches: (data) => set({ trenches: data }),
      projects: [],
      setProjects: (data) => set({ projects: data }),
      bags: [],
      setBags: (data) => set({ bags: data }),
      finds: [],
      setFinds: (data) => set({ finds: data }),
      currContext: null,
      setCurrContext: (data) => set({ currContext: data }),
      currASU: null,
      setCurrASU: (data) => set({ currASU: data }),  
      currTrench: null,
      setCurrTrench: (data) => set({ currTrench: data }),
      currArea: null,
      setCurrArea: (data) => set({ currArea: data }),
      currProject: null,
      setCurrProject: (data) => set({ currProject: data }),
      currBag: null,
      setCurrBag: (data) => set({ currBag: data }),
      currVessel: null,
      setCurrVessel: (data) => set({ currVessel: data }),
      currFind: null,
      setCurrFind: (data) => set({ currFind: data }),
      currSample: null,
      setCurrSample: (data) => set({ currSample: data }),
      currTopo: null,
      setCurrTopo: (data) => set({ currTopo: data }),

      // Survey
      tract: [],
      setTract: (data) => set({ tract: data }),
      area: [],
      setArea: (data) => set({ area: data }),
      scape: [],
      setScape: (data) => set({ scape: data }),
      sample: [],
      setSample: (data) => set({ sample: data }),
      grid: [],
      setGrid: (data) => set({ grid: data }),
      feat: [],
      setFeat: (data) => set({ feat: data }),
      line: [],
      setLine: (data) => set({ line: data }),
      walker: [],
      setWalker: (data) => set({ walker: data }),
      collType: [],
      setCollType: (data) => set({ collType: data }),
      funcArt: [],
      setFuncArt: (data) => set({ funcArt: data }),
      infrMod: [],
      setInfrMod: (data) => set({ infrMod: data }),
      landuse: [],
      setLanduse: (data) => set({ landuse: data }),
      matArt: [],
      setMatArt: (data) => set({ matArt: data }),
      natFeat: [],
      setNatFeat: (data) => set({ natFeat: data }),
      recTypeField: [],
      setRecTypeField: (data) => set({ recTypeField: data }),
      recTypeLab: [],
      setRecTypeLab: (data) => set({ recTypeLab: data }),
      terrain: [],
      setTerrain: (data) => set({ terrain: data }),
      veg: [],
      setVeg: (data) => set({ veg: data }),
      period: [],
      setPeriod: (data) => set({ period: data }),
      scapeType: [],
      setScapeType: (data) => set({ scapeType: data }),
      featureType: [],
      setFeatureType: (data) => set({ featureType: data }),
      natResource: [],
      setNatResource: (data) => set({ natResource: data }),
      depositGeom: [],
      setDepositGeom: (data) => set({ depositGeom: data }),
      quarryLayout: [],
      setQuarryLayout: (data) => set({ quarryLayout: data }),
      // Survey: Loaded records
      currTract: null,
      setCurrTract: (data) => set({ currTract: data }),
      currLine: null,
      setCurrLine: (data) => set({ currLine: data }),
      currSegments: [],
      setCurrSegments: (data) => set({ currSegments: data }),
      currScape: null,
      setCurrScape: (data) => set({ currScape: data }),
      currFeat: null,
      setCurrFeat: (data) => set({ currFeat: data }),
      currGrid: null,
      setCurrGrid: (data) => set({ currGrid: data }),
      currPhoto: null,
      setCurrPhoto: (data) => set({ currPhoto: data }),
    }),
//    {
//      name: 'ikaros-store', // unique name in storage
//      // storage: createJSONStorage(() => localStorage), // default is localStorage
//    }
    {
      name: 'ikaros-store',
      storage: createIndexedDBStorage(),
      partialize: (state) => {
        // Only persist serializable state (no functions, symbols, or non-JSON-safe values)
        const result = {};
        for (const [key, value] of Object.entries(state)) {
          if (NOT_PERSISTED.has(key)) continue;
          try {
            // Try to serialize value; skip if fails
            if (
              typeof value !== 'function' &&
              typeof value !== 'symbol' &&
              value !== undefined
            ) {
              JSON.stringify(value); // Throws if not serializable
              result[key] = value;
            }
          } catch {
            // Skip unserializable values
          }
        }
        return result;
      },
  // Add this line to ensure async storage is awaited on hydration
  migrate: async (persistedState, version) => persistedState,
  // Optionally, add a version number if you want to support migrations
  // version: 1,
    }
  )
);

// Utility function to check localStorage usage (in KB)
export function getLocalStorageUsage() {
  let total = 0;
  for (let key in window.localStorage) {
    if (window.localStorage.hasOwnProperty(key)) {
      const value = window.localStorage.getItem(key);
      total += key.length + (value ? value.length : 0);
    }
  }
  // Returns size in kilobytes
  return (total / 1024).toFixed(2) + ' KB';
}
