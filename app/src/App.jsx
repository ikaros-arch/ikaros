import React, { useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, useParams, Navigate } from 'react-router-dom';
import GAListener from 'components/analytics/GAListener';
import { useKeycloak } from '@react-keycloak/web';
import { isMobile } from 'react-device-detect';
//import { hasRole } from 'helpers/authHelpers';
import { CircularLoading } from '@/components/layout/Loading';
//import setupAxiosInterceptors from 'services/setTokenHeader'
import { useStore, getLocalStorageUsage } from '@/stores/store';
import { roleIsReadOnly } from '@/config/roles';
import Layout from 'pages/Layout';
import { useSurveyData, useMimaData, useExcavationData, EXCAVATION_LOOKUP_VIEWS } from '@/hooks/getData'
import { useOfflineSyncPoll } from '@/hooks/useOfflineSyncPoll'
import axios from 'axios';
import NewBag from 'components/NewBag';
import NewFind from 'components/NewFind';
import NewTrench from 'components/NewTrench';
import NewContext from 'components/NewContext';
import NewAsu from 'components/NewAsu';
import NewMedia from 'components/NewMedia';
import BulkAnalysis from 'components/input/excavation/AnalysePottery';
import { LoggedOut, NoRole } from 'components/LoginMessage';
import { initConnectivity, isOffline, subscribeConnectivity, createReconnectRefresh } from '@/offline/connectivity';
import { applyOfflineEditLock } from '@/offline/editLock';
import { ensureMediaIndex } from '@/offline/offlineStore';
import { saveLastSession, sessionFromKeycloak } from '@/offline/lastSession';

const Relationships = lazy(() => import ('pages/mima/MimaRelationships'));
const Vocabulary = lazy(() => import ('pages/mima/MimaVocabulary'));
const Media = lazy(() => import ('pages/mima/MimaMedia'));
const Map = lazy(() => import ('pages/mima/MimaMap'));
const About = lazy(() => import ('pages/mima/MimaAbout'));
const Audit = lazy(() => import ('pages/Audit'));
const Settings = lazy(() => import ('pages/Settings'));
const MimaSettings = lazy(() => import ('pages/mima/MimaSettings'));
const NoPage = lazy(() => import ('pages/NoPage'));

const Overview = lazy(() => import ('pages/mima/MimaOverview'));
const Documentary = lazy(() => import ('pages/mima/MimaDocumentary'));
const Literary = lazy(() => import ('pages/mima/MimaLiterary'));
const Archaeological = lazy(() => import ('pages/mima/MimaArchaeological'));
const Visual = lazy(() => import ('pages/mima/MimaVisual'));
const SurveyMenu = lazy(() => import ('pages/survey/SurveyMenu'));
const SurveyLine = lazy(() => import ('pages/survey/SurveyLine'));
const SurveyTract = lazy(() => import ('pages/survey/SurveyTract'));
const SurveyFeature = lazy(() => import ('pages/survey/SurveyFeature'));
const SurveyPhoto = lazy(() => import ('pages/survey/SurveyPhoto'));
const SurveyScape = lazy(() => import ('pages/survey/SurveyScape'));
const DesktopScape = lazy(() => import ('pages/survey/DesktopScape'));
const SurveyFind = lazy(() => import ('pages/survey/SurveyFind'));
const SurveyGeometry = lazy(() => import ('pages/survey/SurveyGeometry'));
const SurveySelTract = lazy(() => import ('pages/survey/SurveySelTract'));
const SurveySelLine = lazy(() => import ('pages/survey/SurveySelLine'));
const SurveySelFeat = lazy(() => import ('pages/survey/SurveySelFeat'));
const SurveySelScape = lazy(() => import ('pages/survey/SurveySelScape'));
const SurveySelGrid = lazy(() => import ('pages/survey/SurveySelGrid'));
const SurveyGrid = lazy(() => import ('pages/survey/SurveyGrid'));
const SurveySelSample = lazy(() => import ('pages/survey/SurveySelSample'));
const SurveySample = lazy(() => import ('pages/survey/SurveySample'));

const Menu = lazy(() => import ('pages/excavation/Menu'));
const Trench = lazy(() => import ('pages/excavation/Trench'));
const Area = lazy(() => import ('pages/excavation/Area'));
const Project = lazy(() => import ('pages/excavation/Project'));
const Context = lazy(() => import ('pages/excavation/Context'));
const Bag = lazy(() => import ('pages/excavation/Bag'));
const Vessel = lazy(() => import ('pages/excavation/Vessel'));
const ApothikiCrate = lazy(() => import ('pages/excavation/ApothikiCrate'));
const ApothikiLocation = lazy(() => import ('pages/excavation/ApothikiLocation'));
const ApothikiCheck = lazy(() => import ('pages/excavation/ApothikiCheck'));
const Find = lazy(() => import ('pages/excavation/Find'));
const Topo = lazy(() => import ('pages/excavation/Topo'));
const FullMap = lazy(() => import ('pages/excavation/Map'));
const Matrix = lazy(() => import ('pages/excavation/Relationships'));
const Notes = lazy(() => import ('pages/excavation/Notes'));
const KerosAbout = lazy(() => import ('pages/excavation/About'));
const KerosMedia = lazy(() => import ('pages/excavation/Media'));
const KerosVocab = lazy(() => import ('pages/excavation/Vocabulary'));
const Analysis = lazy(() => import ('pages/excavation/Analysis'));


export default function App() {
//  const renderCount = useRef(0);
//  renderCount.current += 1;
//  console.log(`App render count: ${renderCount.current}`);
//  
//  useEffect(() => {
//    console.log('App component mounted');
//    return () => {
//      console.log('App component unmounted');
//    };
//  }, []);
//  
  const { keycloak, initialized } = useKeycloak();
  const modules = useStore.getState().modules;
  const anonAccess = useStore.getState().env.anonAccess;
  const fetchExcavationData = useExcavationData();
  const fetchSurveyData = useSurveyData();
  const fetchMimaData = useMimaData();
  /**
   * Background sync poll (Phase I.3 step 8). Mounted here, at the shell, so
   * it is alive for the whole session — it previously hung off the Settings
   * card's hook and therefore only ran while that page was open.
   *
   * When a tick applies something that `useExcavationData` holds, reload it
   * (Phase I.4 step 1). The store is otherwise populated once per page load,
   * so without this the mirror moves on underneath a screen that keeps
   * showing what was true at login — a vocabulary term added by a colleague
   * would need a reload to appear. The reload is cheap: most of these views
   * are served from the mirror (offline/lookupCache.js), which the tick has
   * just brought up to date.
   */
  const onSyncApplied = useCallback((changed) => {
    if (changed.some((view) => EXCAVATION_LOOKUP_VIEWS.has(view))) fetchExcavationData();
  }, [fetchExcavationData]);
  // A real signed-in session: the offline stand-in has no token
  // (offline/offlineKeycloak.js), and the outbox must not be sent without one.
  const hasSession = useCallback(
    () => Boolean(keycloak?.token) && !keycloak?.offlineSession,
    [keycloak]
  );
  useOfflineSyncPoll({ onApplied: onSyncApplied, hasSession });

  const userRole = useStore(state => state.userRole);
  const setUserRole = useStore(state => state.setUserRole);
  const kcClient = useStore(state => state.env.kcClient);
  const kcRoleClient = useStore(state => state.env.kcRoleClient);
  const popData = useStore(state => state.popData);
  const setEditMode = useStore(state => state.setEditMode);
  //const setSnackbarOpen = useStore(state => state.setSnackbarOpen);
  //const setSnackbarData = useStore(state => state.setSnackbarData);

  // Offline detection (Phase I.1 Step 5) — a no-op outside the native app.
  useEffect(() => initConnectivity(), []);

  // Offline sessions are read-only: lock the global edit flag for the outage and
  // restore the user's own setting on reconnect (see offline/editLock.js).
  const editLockSaved = useRef(null);
  // Phase I.2: offline, a user who would be editing online may still create
  // the record types the outbox supports (see offline/editLock.js). `saved`
  // is exactly "would be editing online" while the lock holds.
  const syncOfflineAuthoring = () => {
    useStore.getState().setOfflineAuthoring(isOffline() && editLockSaved.current === true);
  };
  useEffect(() => {
    const apply = (offline) => {
      if (offline) ensureMediaIndex(); // cached thumbnails, once we actually need them
      const next = applyOfflineEditLock({
        offline,
        editMode: useStore.getState().editMode,
        saved: editLockSaved.current,
      });
      editLockSaved.current = next.saved;
      setEditMode(next.editMode);
      syncOfflineAuthoring();
    };
    // An offline resume is pinned before this mounts, so no change event is coming.
    if (isOffline()) apply(true);
    return subscribeConnectivity(apply);
  }, []);

  useEffect(() => subscribeConnectivity(createReconnectRefresh(keycloak)), [keycloak]);

  // Remember who is signed in, so a later launch with no connection can resume as them
  // (offline/boot.js). Never from an offline session itself: that has no real sign-in behind it.
  useEffect(() => {
    if (!keycloak.authenticated || keycloak.offlineSession) return;
    const session = sessionFromKeycloak(keycloak, { kcRoleClient, kcClient });
    if (session) saveLastSession(window.localStorage, session);
  }, [keycloak.authenticated, keycloak.token, kcRoleClient, kcClient]);

  // Updates the axios interceptors whenever the token changes
//  useEffect(() => {
//    if (keycloak.token) {
//      // When axios makes API calls the token will be sent automatically      
//      setupAxiosInterceptors(keycloak.token);
//      console.log("Authentication bearer set.")
//
//    }
//  }, [keycloak.token]);
//
//  // Check token validity and refresh if necessary before making a request
//  useEffect(() => {
//    if (keycloak.authenticated) {
//      try {
//        keycloak.updateToken(5)
//            .then(refreshed => {
//              if (refreshed) {
//                console.log('Token was successfully refreshed');
//              } else {
//                console.log('Token is still valid');
//              }
//            })      
//      } catch (error) {
//        console.error('Failed to refresh token', error);
//        throw error;
//      }
//    }
//  }, [keycloak.authenticated, keycloak.token]);
//
  if (isMobile) {
    console.log("Mobile detected")
  } else {
    console.log("Desktop detected")
  }

  // Check local storage usage
  //  useEffect(() => {
  //    const usage = getLocalStorageUsage();
  //    console.log(`Local storage usage: ${usage} bytes`);
  //  }, []);

  // Setup the Axios interceptor
  useEffect(() => {
    // Ensure the interceptor is set up only once
    const interceptor = axios.interceptors.request.use(config => {
      if (keycloak.token) {
        config.headers.Authorization = `Bearer ${keycloak.token}`;
      }
      return config;
    }, error => {
      return Promise.reject(error);
    });
    // Eject the interceptor when component unmounts
    return () => {
      axios.interceptors.request.eject(interceptor);
    };
  }, []); // Empty dependency array to set it up only on mount

  // Token refresh logic
  useEffect(() => {
    if (keycloak.authenticated) {
      //setSnackbarOpen(false)
      const refreshInterval = setInterval(() => {
        keycloak.updateToken(70) // Set minValidity to a reasonable time, like 70 seconds before it expires
          .then(refreshed => {
            if (refreshed) {
              console.log('Token was successfully refreshed');
            } else {
              console.log('Token is still valid');
            }
          })
          .catch(error => {
            console.error('Failed to refresh token', error);
          });
      }, 60000); // Check every minute as an example
      // Set the edit mode based on user role. Per the access ladder in
      // config/roles.js, only read_only (and anonymous) lack write access;
      // every other role gets edit mode and the API enforces the finer
      // per-group limits. The authoritative role is the one the DATABASE
      // enforces: resource_access.<kcRoleClient>.roles[0] (what PostgREST
      // reads). This can differ from the login client (kcClient), so we
      // prefer the DB-role client and fall back only if it's absent.
      const roleClient = keycloak.resourceAccess?.[kcRoleClient]
        ? kcRoleClient
        : kcClient;
      const activeRole = keycloak.resourceAccess?.[roleClient]?.roles?.[0];
      const roleCanEdit = !roleIsReadOnly(activeRole);
      // While offline the lock owns editMode; this only updates what gets restored.
      if (isOffline()) {
        editLockSaved.current = roleCanEdit;
        syncOfflineAuthoring();
      } else setEditMode(roleCanEdit);
      // Clean up interval on component unmount
      return () => clearInterval(refreshInterval);
    } else {
      // If not authenticated, clear the edit mode
      setEditMode(false);
      //setSnackbarData ({
      //  "actionType": "announcement",
      //  "messageType": "warning",
      //  "messageText": `The Ancient Mediterranean Incarceration Database is coming soon.`,
      //});
      //setSnackbarOpen(true)
    }
  }, [keycloak.authenticated, keycloak.token]);

  useEffect(() => {
      if (modules.includes("survey") && !popData){
        fetchSurveyData();
      }
      if (modules.includes("excavation") && !popData){
        fetchExcavationData();
      }
      if (modules.includes("mima") && !popData){
        fetchMimaData();
      }
    if (keycloak.authenticated) {
      // get user role from Keycloak — must run regardless of popData, otherwise
      // an authenticated login that happens AFTER anonymous popData has loaded
      // would leave userRole null and the app would show <NoRole/>. Use the
      // DB-role client (what PostgREST enforces), falling back to the login
      // client only when that claim is absent from the token.
      const roleClient = keycloak.resourceAccess?.[kcRoleClient]
        ? kcRoleClient
        : kcClient;
      setUserRole(keycloak.resourceAccess?.[roleClient]?.roles?.[0])
    } else if (anonAccess && !popData) {
      setUserRole('anonymous');
    }
  }, [keycloak.token, fetchSurveyData, fetchMimaData, fetchExcavationData]);

  // When the user transitions from anonymous → authenticated we must
  // re-run the per-module fetchers even though `popData` is already
  // true. The initial-load block above is guarded by `!popData`, so
  // without this effect the activeActor lookup (which only runs when
  // keycloak.authenticated) would never fire, leaving Settings empty
  // and saves failing with "actor not set".
  const prevAuth = useRef(false);
  useEffect(() => {
    const justLoggedIn = keycloak.authenticated && !prevAuth.current;
    prevAuth.current = keycloak.authenticated;
    if (!justLoggedIn) return;
    if (modules.includes('survey')) fetchSurveyData();
    if (modules.includes('excavation')) fetchExcavationData();
    if (modules.includes('mima')) fetchMimaData();
  }, [keycloak.authenticated, keycloak.token]);

  // Reload data caches whenever the user's data-scope changes
  // (Settings → Data scope). We watch the three scope keys on
  // `userSettings` and re-run the per-module fetchers so lists,
  // maps and lookups reflect the new scope without a manual reload.
  const scopeProjects = useStore(state => state.userSettings?.scopeProjects);
  const scopeAreas = useStore(state => state.userSettings?.scopeAreas);
  const scopeTrenches = useStore(state => state.userSettings?.scopeTrenches);
  useEffect(() => {
    if (!popData) return; // initial load handled above
    if (modules.includes('survey')) fetchSurveyData();
    if (modules.includes('excavation')) fetchExcavationData();
    if (modules.includes('mima')) fetchMimaData();
    // fetchers come from hooks and are stable for a given render of
    // App; depending on them would re-trigger unnecessarily, so we
    // intentionally only watch the scope keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    JSON.stringify(scopeProjects || []),
    JSON.stringify(scopeAreas || []),
    JSON.stringify(scopeTrenches || []),
  ]);

  // When component mounts
  useEffect(() => {
    // Add class to body
    document.body.className = 'w3-light-grey';
    // When component unmounts
    return () => {
      // Remove class from body
      document.body.className = '';
    }
  }, []);

  // helper redirect component for codes like /A123 -> /Archaeological/A123
  function RedirectByPrefix() {
    const { code } = useParams();
    const m = code?.match(/^([ADLVadlv])(\d+)$/);
    if (!m) return <NoPage />; // not a known code -> show 404

    const prefix = m[1].toUpperCase();
    const map = {
      A: 'Archaeological',
      D: 'Documentary',
      L: 'Literary',
      V: 'Visual'
    };
    return <Navigate to={`/${map[prefix]}/${code}`} replace />;
  }

  if (!initialized) {
    return <CircularLoading/>;
  } else if (keycloak.authenticated && !userRole) {
    return <NoRole keycloak={keycloak} />;
  }

  if (!anonAccess && !keycloak.authenticated) {
    return (
      <LoggedOut keycloak={keycloak} />
    );
  }

  return (
    <BrowserRouter>
      <GAListener />
      <Suspense fallback={<CircularLoading/>}>
        <Routes>
          <Route path="/" element={<Layout />}>
            {modules.includes("mima") &&
              <>
                {/* route /A123, /D123, /L123, /V123 -> redirect to their canonical sections */}
                <Route path=":code" element={<RedirectByPrefix />} />
                <Route index element={<About />} />
                  <Route path="Overview" element={<Overview />} />
                  <Route path="Documentary" element={<Documentary />}>
                    <Route path=":id" element={<Documentary />} />
                  </Route>
                  <Route path="Literary" element={<Literary />} >
                    <Route path=":id" element={<Literary />} />
                  </Route>
                  <Route path="Archaeological" element={<Archaeological />} >
                    <Route path=":id" element={<Archaeological />} />
                  </Route>
                  <Route path="Visual" element={<Visual />} >
                    <Route path=":id" element={<Visual />} />
                  </Route>
                  <Route path="Vocabulary" element={<Vocabulary />} >
                    <Route path=":type" element={<Vocabulary />}>
                      <Route path=":id" element={<Vocabulary />} />
                    </Route>
                  </Route>
                  <Route path="Map" element={<Map />} >
                    <Route path=":id" element={<Map />} />
                  </Route>
                  <Route path="Media" element={<Media />} >
                    <Route path=":id" element={<Media />} />
                  </Route>
                {keycloak.authenticated && (
                <>
                  <Route path="Relationships" element={<Relationships />} />
                  <Route path="Audit" element={<Audit />} >
                    <Route path=":id" element={<Audit />} />
                  </Route>
                  <Route path="settings" element={<MimaSettings />} />
                </>
                )}
              </>
            }
            {modules.includes("excavation") && 
              <>
                <Route index element={<Menu />} />
                <Route path="Context" element={<Context />}>
                  <Route path=":type" element={<Context />} >
                    <Route path=":id" element={<Context />} />
                  </Route>
                </Route>
                <Route path="Context/Add" element={<NewContext />} />
                <Route path="Trench" element={<Trench />} >
                  <Route path=":id" element={<Trench />} />
                </Route>
                <Route path="Trench/Add" element={<NewTrench />} />
                <Route path="Area" element={<Area />} >
                  <Route path=":id" element={<Area />} />
                </Route>
                <Route path="Project" element={<Project />} >
                  <Route path=":id" element={<Project />} />
                </Route>
                <Route path="Find" element={<Find />} >
                  <Route path=":id" element={<Find />} />
                </Route>
                <Route path="Find/Add" element={<NewFind />} />
                <Route path="Bag" element={<Bag />}>
                  <Route path=":type" element={<Bag />} >
                    <Route path=":id" element={<Bag />} />
                  </Route>
                </Route>
                <Route path="Bag/Add" element={<NewBag />} />
                <Route path="Asu/Add" element={<NewAsu />} />
                <Route path="Media/Add" element={<NewMedia />} />
                <Route path="Vessel" element={<Vessel />}>
                  <Route path=":type" element={<Vessel />} >
                    <Route path=":id" element={<Vessel />} />
                  </Route>
                </Route>
                <Route path="Topo" element={<Topo />} >
                  <Route path=":id" element={<Topo />} />
                </Route>
                <Route path="Analysis" element={<Analysis />}>
                  <Route path=":type" element={<Analysis />} >
                    <Route path=":id" element={<Analysis />} />
                  </Route>
                </Route>
                <Route path="Analysis/Pottery/Bulk" element={<BulkAnalysis />} />
                <Route path="Vocabulary" element={<KerosVocab />} >
                  <Route path=":type" element={<KerosVocab />}>
                    <Route path=":id" element={<KerosVocab />} />
                  </Route>
                </Route>
                <Route path="Relationships" element={<Matrix />} />
                <Route path="Media" element={<KerosMedia />} >
                  <Route path=":type" element={<KerosMedia />} >
                    <Route path=":id" element={<KerosMedia />} />
                  </Route>
                </Route>
                <Route path="Map" element={<FullMap />} />
                <Route path="Apothiki" element={<Navigate to="Check" replace />} />
                <Route path="Apothiki/Check" element={<ApothikiCheck />} />
                <Route path="Apothiki/Crate" element={<ApothikiCrate />} >
                  <Route path=":id" element={<ApothikiCrate />} />
                </Route>
                <Route path="Apothiki/Location" element={<ApothikiLocation />} >
                  <Route path=":id" element={<ApothikiLocation />} />
                </Route>
                <Route path="Notes" element={<Notes />} >
                  <Route path=":id" element={<Notes />} />
                </Route>
                <Route path="About" element={<KerosAbout />} />
                <Route path="Audit" element={<Audit />} >
                  <Route path=":id" element={<Audit />} />
                </Route>
                <Route path="settings" element={<Settings />} />
              </>
            }
            {modules.includes("survey") && 
              <>
                <Route path="/" element={<SurveyMenu />} />
                <Route path="surv_tract" element={<SurveyTract />} >
                  <Route path="select" element={<SurveySelTract />} />
                  <Route path="photo" element={<SurveyPhoto parent={'tract'} />} />
                </Route>
                <Route path="surv_line" element={<SurveyLine />} >
                  <Route path="select" element={<SurveySelLine />} />
                  <Route path="find" element={<SurveyFind parent={'line'} />} >
                    <Route path="photo" element={<SurveyPhoto parent={'find'} />} />
                  </Route>
                </Route>
                <Route
                  path="surv_scape"
                  element={
                    isMobile ? <SurveyScape /> : <DesktopScape />
                  }
                >
                  <Route path="select" element={<SurveySelScape />} />
                  <Route path="geom" element={<SurveyGeometry parent={'scape'} />} />
                  <Route path="photo" element={<SurveyPhoto parent={'scape'} />} />
                </Route>
                <Route path="surv_feature" element={<SurveyFeature />} >
                  <Route path="select" element={<SurveySelFeat />} />
                  <Route path="geom" element={<SurveyGeometry parent={'feature'} />} />
                  <Route path="photo" element={<SurveyPhoto parent={'feature'} />} />
                </Route>
                <Route path="surv_grid" element={<SurveyGrid />} >
                  <Route path="select" element={<SurveySelGrid />} />
                  <Route path="geom" element={<SurveyGeometry parent={'grid'} />} />
                  <Route path="photo" element={<SurveyPhoto parent={'grid'} />} />
                  <Route path="find" element={<SurveyFind parent={'grid'} />} >
                    <Route path="photo" element={<SurveyPhoto parent={'find'} />} />
                  </Route>
                </Route>
                <Route path="surv_sample" element={<SurveySample />} >
                  <Route path="select" element={<SurveySelSample />} />
                </Route>
                <Route path="surv_map" element={<SurveyGeometry />} />
                <Route path="surv_find" element={<SurveyFind />} >
                  <Route path="photo" element={<SurveyPhoto parent={'find'} />} />
                </Route>
                <Route path="Audit" element={<Audit />} >
                  <Route path=":id" element={<Audit />} />
                </Route>
                <Route path="settings" element={<Settings />} />
              </>
            }
            <Route path="*" element={<NoPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
};

