import { useCallback, useRef } from 'react';
import { useStore } from '@/stores/store';
import { makeRequest, NO_LOOKUP_CACHE_HEADER } from 'services/query';
import { useKeycloak } from '@react-keycloak/web';

/**
 * The views `useExcavationData` preloads into the store.
 *
 * Exported so the background sync can tell whether a tick touched anything
 * this hook holds, and re-run it if so (Phase I.4 step 1). Without that, the
 * store keeps whatever was true at page load while the mirror moves on
 * underneath it — the staleness that made "load once per reload" worth
 * revisiting in the first place.
 */
export const EXCAVATION_LOOKUP_VIEWS = new Set([
  'edit_actor', 'list_context', 'list_context_asu', 'list_terms',
  'list_projects', 'list_areas', 'list_trenches', 'list_phases',
  'list_relations', 'list_finds_lookup', 'list_equipment',
]);

export const useExcavationData = () => {
  const { keycloak } = useKeycloak();

  const setPopData = useStore(state => state.setPopData);
  const setActiveActor = useStore(state => state.setActiveActor);
  const setUserSettings = useStore(state => state.setUserSettings);
  const setActors = useStore(state => state.setActors);
  const setTerms = useStore(state => state.setTerms);
  const setTermTypes = useStore(state => state.setTermTypes);
  const setContexts = useStore(state => state.setContexts);
  const setASUs = useStore(state => state.setASUs);
  const setProjects = useStore(state => state.setProjects);
  const setAreas = useStore(state => state.setAreas);
  const setTrenches = useStore(state => state.setTrenches);
  const setPhases = useStore(state => state.setPhases);
  const setRelations = useStore(state => state.setRelations);
  const setFinds = useStore(state => state.setFinds);
  const setEquipment = useStore(state => state.setEquipment);

  // Single in-flight guard: prevents a second concurrent Promise.all
  // batch from kicking off if `fetchData` is invoked twice in quick
  // succession (e.g. App re-renders during the initial load window).
  // `pendingRef` records that *another* fetch was requested while one
  // was in flight — when the current batch finishes we replay it once.
  // This matters for the activeActor lookup: the initial load may run
  // before Keycloak has authenticated, and the "justLoggedIn" effect
  // in App.jsx then needs to trigger another fetch to backfill the
  // actor record. Without the replay it would be silently dropped.
  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);

  // useCallback with empty deps keeps the returned function reference
  // stable across re-renders. Zustand setters and the keycloak
  // singleton are themselves stable, so omitting them from the deps
  // is safe and avoids the cascade that previously made App.jsx's
  // dependency-driven effect re-fire and refetch every list multiple
  // times.
  /**
   * `live: true` bypasses the lookup cache (Phase I.3 step 7).
   *
   * The initial load wants the cache — that is the startup win, and these
   * vocabularies barely change. But the nine call sites that run this
   * *immediately after creating a record* must not: served from the mirror
   * they would hand back rows without the new record, and the user would
   * watch their own new context fail to appear in a picker. Those pass
   * `{ live: true }`, which skips the lookup cache (`X-No-Lookup-Cache`):
   * online the pickers come from the server, which has the new record.
   * Offline they still come from the mirror, which is where a record created
   * offline is (Phase I.2) — the old `X-Live-Only` failed there instead.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchData = useCallback(async ({ live = false } = {}) => {
    const hdr = live ? { [NO_LOOKUP_CACHE_HEADER]: '1' } : {};
    if (inFlightRef.current) {
      pendingRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      let userData = [];
      // Only look up the actor record if Keycloak has populated the
      // email claim — otherwise PostgREST receives `?email=ilike.undefined`
      // which returns zero rows and clobbers activeActor with undefined.
      const email = keycloak.tokenParsed?.email;
      if (keycloak.authenticated && email) {
        userData = await makeRequest('get', `edit_actor?email=ilike.${email}`, {}, { ...hdr });
        if (userData?.[0]) {
          setActiveActor(userData[0]);
          setUserSettings(userData[0].settings || {});
        } else {
          console.warn('No actor record found for', email);
        }
      }
      const [
        actorData,
        contextData,
        asuData,
        termData,
        projectData,
        areaData,
        trenchData,
        phaseData,
        relationData,
        findData,
        equipmentData
      ] = await Promise.all([
        makeRequest('get', `edit_actor`, {}, { ...hdr }),
        makeRequest('get', 'list_context', {}, { ...hdr }),
        makeRequest('get', 'list_context_asu', {}, { ...hdr }),
        makeRequest('get', 'list_terms', {}, { ...hdr }),
        // The scope picker (Settings → Data scope) needs the full
        // list of projects/areas/trenches regardless of the active
        // scope, otherwise the user couldn't widen it again.
        makeRequest('get', 'list_projects', {}, { 'X-Skip-Scope': '1', ...hdr }),
        makeRequest('get', 'list_areas', {}, { 'X-Skip-Scope': '1', ...hdr }),
        makeRequest('get', 'list_trenches', {}, { 'X-Skip-Scope': '1', ...hdr }),
        makeRequest('get', 'list_phases', {}, { ...hdr }),
        makeRequest('get', 'list_relations', {}, { ...hdr }),
        makeRequest('get', 'list_finds_lookup', {}, { ...hdr }),
        makeRequest('get', 'list_equipment', {}, { ...hdr })
      ]);
      setActors(actorData)

      const transformedTerms = termData.reduce((acc, item) => {
        acc[item.type] = item.terms;
        return acc;
      }, {});
      // console.log(transformedTerms)
      let term_types = Object.keys(transformedTerms);
      // console.log(term_types)
      setTermTypes(term_types);
      setTerms(transformedTerms);
      setContexts(contextData);
      setASUs(asuData);
      setProjects(projectData);
      setAreas(areaData);
      setTrenches(trenchData);
      setPhases(phaseData);
      setRelations(relationData);
      setFinds(findData);
      setEquipment(equipmentData);
      setPopData(true);
    } catch (error) {
      console.error('An error occurred while fetching data: ', error);
      setPopData(false);
      // handle error, maybe set a state variable to show an error message.
    } finally {
      inFlightRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        // Replay with the same mode: a queued post-create refresh must not
        // be downgraded to a cached read.
        fetchData({ live });
      }
    }
  }, []);

  return fetchData
};

export const useSurveyData = () => {
  const { keycloak } = useKeycloak();

  const setPopData = useStore(state => state.setPopData);

  const setActiveActor = useStore(state => state.setActiveActor);
  const setUserSettings = useStore(state => state.setUserSettings);
  const setArea = useStore(state => state.setArea);
  const setTract = useStore(state => state.setTract);
  const setScape = useStore(state => state.setScape);
  const setGrid = useStore(state => state.setGrid);
  const setFeat = useStore(state => state.setFeat);  
  const setLine = useStore(state => state.setLine);  
  const setWalker = useStore(state => state.setWalker);
  const setCollType = useStore(state => state.setCollType);
  const setFuncArt = useStore(state => state.setFuncArt);
  const setInfrMod = useStore(state => state.setInfrMod);
  const setLanduse = useStore(state => state.setLanduse);
  const setMatArt = useStore(state => state.setMatArt);
  const setNatFeat = useStore(state => state.setNatFeat);
  const setRecTypeField = useStore(state => state.setRecTypeField);
  const setRecTypeLab = useStore(state => state.setRecTypeLab);
  const setTerrain = useStore(state => state.setTerrain);
  const setScapeType = useStore(state => state.setScapeType);
  const setFeatureType = useStore(state => state.setFeatureType);
  const setNatResource = useStore(state => state.setNatResource);  
  const setDepositGeom = useStore(state => state.setDepositGeom);  
  const setQuarryLayout = useStore(state => state.setQuarryLayout);  
  const setVeg = useStore(state => state.setVeg);
  const setPeriod = useStore(state => state.setPeriod);

  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);

  /**
   * `live: true` bypasses the lookup cache (Phase I.3 step 7).
   *
   * The initial load wants the cache — that is the startup win, and these
   * vocabularies barely change. But the nine call sites that run this
   * *immediately after creating a record* must not: served from the mirror
   * they would hand back rows without the new record, and the user would
   * watch their own new context fail to appear in a picker. Those pass
   * `{ live: true }`, which skips the lookup cache (`X-No-Lookup-Cache`):
   * online the pickers come from the server, which has the new record.
   * Offline they still come from the mirror, which is where a record created
   * offline is (Phase I.2) — the old `X-Live-Only` failed there instead.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchData = useCallback(async ({ live = false } = {}) => {
    const hdr = live ? { [NO_LOOKUP_CACHE_HEADER]: '1' } : {};
    if (inFlightRef.current) {
      pendingRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      let userData = [];
      const email = keycloak.tokenParsed?.email;
      if (keycloak.authenticated && email) {
        userData = await makeRequest('get', `edit_actor?email=ilike.${email}`, {}, { ...hdr });
        if (userData?.[0]) {
          setActiveActor(userData[0]);
          setUserSettings(userData[0].settings || {});
        } else {
          console.warn('No actor record found for', email);
        }
      }

      const [
        areaList,
        tractList, 
        scapeList, 
        gridList,
        featList,
        lineList,
        walkerList, 
        collTypeList,
        funcArtList, 
        infrModList, 
        landuseList, 
        matArtList, 
        natFeatList,
        recTypeFieldList,
        recTypeLabList,
        terrainList,
        scapeTypeList,
        featureTypeList,
        scapeNatRecList,
        scapeDepGeomList,
        quarryLayoutList,
        vegList,
        periodList
      ] = await Promise.all([
        makeRequest('get', 'list_area', {}, {}),
        makeRequest('get', 'list_tract', {}, {}),
        makeRequest('get', 'list_scape', {}, {}),
        makeRequest('get', 'list_grid', {}, {}),
        makeRequest('get', 'list_feature', {}, {}),
        makeRequest('get', 'list_line', {}, {}),
        makeRequest('get', 'list_walkers', {}, {}),
        makeRequest('get', 'list_collection_type', {}, {}),
        makeRequest('get', 'list_function_artefact', {}, {}),
        makeRequest('get', 'list_infrastructure_modern', {}, {}),
        makeRequest('get', 'list_landuse', {}, {}),
        makeRequest('get', 'list_material_artefact', {}, {}),
        makeRequest('get', 'list_natural_features', {}, {}),
        makeRequest('get', 'list_recording_type_field', {}, {}),
        makeRequest('get', 'list_recording_type_lab', {}, {}),
        makeRequest('get', 'list_terrain', {}, {}),
        makeRequest('get', 'list_scapetypes', {}, {}),
        makeRequest('get', 'list_featuretypes', {}, {}),
        makeRequest('get', 'list_natural_resources', {}, {}),
        makeRequest('get', 'list_deposit_geometry', {}, {}),
        makeRequest('get', 'list_quarry_layout', {}, {}),
        makeRequest('get', 'list_vegetation', {}, {}),
        makeRequest('get', 'list_periods', {}, {})
      ]);
      setArea(areaList);
      setTract(tractList);
      setScape(scapeList);
      setGrid(gridList); 
      setFeat(featList); 
      setLine(lineList); 
      setWalker(walkerList);
      setCollType(collTypeList);
      setFuncArt(funcArtList);
      setInfrMod(infrModList);
      setLanduse(landuseList);
      setMatArt(matArtList);
      setNatFeat(natFeatList);
      setRecTypeField(recTypeFieldList);
      setRecTypeLab(recTypeLabList);
      setTerrain(terrainList);
      setScapeType(scapeTypeList);
      setFeatureType(featureTypeList);
      setNatResource(scapeNatRecList);
      setDepositGeom(scapeDepGeomList);
      setQuarryLayout(quarryLayoutList);
      setVeg(vegList);
      setPeriod(periodList);
      setPopData(true);
    } catch (error) {
      console.error('An error occurred while fetching data: ', error);
      setPopData(false);
      // handle error, maybe set a state variable to show an error message.
    } finally {
      inFlightRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        // Replay with the same mode: a queued post-create refresh must not
        // be downgraded to a cached read.
        fetchData({ live });
      }
    }
  }, []);
  return fetchData
};  

export const useMimaData = () => {
  const { keycloak } = useKeycloak();

  const setPopData = useStore(state => state.setPopData);
  const setActiveActor = useStore(state => state.setActiveActor);
  const setUserSettings = useStore(state => state.setUserSettings);
  const setActors = useStore(state => state.setActors);
  const setTerms = useStore(state => state.setTerms);
  const setPlaces = useStore(state => state.setPlaces);
  const setTermTypes = useStore(state => state.setTermTypes);
  const setRecordLookup = useStore(state => state.setRecordLookup);
  const setMediaTypes = useStore(state => state.setMediaTypes);

  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);

  /**
   * `live: true` bypasses the lookup cache (Phase I.3 step 7).
   *
   * The initial load wants the cache — that is the startup win, and these
   * vocabularies barely change. But the nine call sites that run this
   * *immediately after creating a record* must not: served from the mirror
   * they would hand back rows without the new record, and the user would
   * watch their own new context fail to appear in a picker. Those pass
   * `{ live: true }`, which skips the lookup cache (`X-No-Lookup-Cache`):
   * online the pickers come from the server, which has the new record.
   * Offline they still come from the mirror, which is where a record created
   * offline is (Phase I.2) — the old `X-Live-Only` failed there instead.
   */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchData = useCallback(async ({ live = false } = {}) => {
    const hdr = live ? { [NO_LOOKUP_CACHE_HEADER]: '1' } : {};
    if (inFlightRef.current) {
      pendingRef.current = true;
      return;
    }
    inFlightRef.current = true;
    try {
      let userData = [];
      const email = keycloak.tokenParsed?.email;
      if (keycloak.authenticated && email) {
        userData = await makeRequest('get', `edit_actor?email=ilike.${email}`, {}, { ...hdr });
        if (userData?.[0]) {
          setActiveActor(userData[0]);
          setUserSettings(userData[0].settings || {});
        } else {
          console.warn('No actor record found for', email);
        }
      }
      const [
        actorData,
        termData,
        placeData,
        recordData,
        mediaTypeData
      ] = await Promise.all([
        makeRequest('get', 'list_actors', {}, {}),
        makeRequest('get', 'v_terms', {}, {}),
        makeRequest('get', 'v_place', {}, {}),
        makeRequest('get', 'list_records', {}, {}),
        makeRequest('get', 'lookup_media_type', {}, {}),
      ]);
      setActors(actorData)
      let term_types = Object.keys(termData[0]); 
      setTermTypes(term_types); 
//      let doc_format = termData.find(el => el.term_type === 'doc_format').terms;
//      let doc_support = termData.find(el => el.term_type === 'doc_support').terms;
//      let doc_type = termData.find(el => el.term_type === 'doc_type').terms;
//      let vis_type = termData.find(el => el.term_type === 'vis_type').terms;
//      let vis_material = termData.find(el => el.term_type === 'vis_material').terms;
//      let incarceration_reason = termData.find(el => el.term_type === 'incarceration_reason').terms;
//      let index_topic = termData.find(el => el.term_type === 'index_topic').terms;
//      let keyword = termData.find(el => el.term_type === 'keyword').terms;
//      let tag = termData.find(el => el.term_type === 'tag').terms;
//      let newTerms = {
//        "doc_format": doc_format,
//        "doc_support": doc_support,
//        "doc_type": doc_type,
//        "vis_type": vis_type,
//        "vis_material": vis_material,
//        "incarceration_reason": incarceration_reason,
//        "index_topic": index_topic,
//        "keyword": keyword,
//        "tag": tag
//      };
      setTerms(termData[0]);
      setPlaces(placeData);
      setRecordLookup(recordData);
      setMediaTypes(mediaTypeData);
      setPopData(true);
    } catch (error) {
      console.error('An error occurred while fetching data: ', error);
      setPopData(false);
      // handle error, maybe set a state variable to show an error message.
    } finally {
      inFlightRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        // Replay with the same mode: a queued post-create refresh must not
        // be downgraded to a cached read.
        fetchData({ live });
      }
    }
  }, []);

  return fetchData
};