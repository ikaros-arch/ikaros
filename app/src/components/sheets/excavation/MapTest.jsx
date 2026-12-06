// src/components/MapComponent.js
import React, { useEffect, useRef, useState } from 'react';
import 'ol/ol.css';
import { Map, View } from 'ol';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import OSM from 'ol/source/OSM';
import VectorSource from 'ol/source/Vector';
import GeoJSON from 'ol/format/GeoJSON';
import { Style, Fill, Stroke, Text, Circle } from 'ol/style';
import { Point } from 'ol/geom';
import * as proj from 'ol/proj';
import { register } from 'ol/proj/proj4';
import Projection from 'ol/proj/Projection';
import proj4 from 'proj4';
// import OLCesium from 'olcs/OLCesium';
import { format, parseISO } from 'date-fns';
import { ViewTable } from 'components/layout/Table';
import { useDataLoader } from 'hooks/useDataLoader';
import { colDef, linkColDef, standardColDef } from '@/helpers/renderers';


// Format the per-geometry parent label as "<context>⚹<asu>" (e.g. "4⚹1")
// when the geometry is attached to an ASU. Returns an empty string when
// the geometry is parented directly on a context (no ASU).
const renderContextAsu = (params) => {
  const ctx = params.row?.identifier;
  const asu = params.row?.asu_identifier;
  if (asu == null || asu === '') return '';
  return `${ctx ?? '?'}⚹${asu}`;
};

// Combine updated_at (ISO timestamp) + updated_by (actor name) into one
// compact cell. Date is shown as dd/MMM/yyyy to match the rest of the app.
const renderUpdated = (params) => {
  const raw  = params.row?.updated_at;
  const who  = params.row?.updated_by;
  const date = raw ? format(parseISO(raw), 'dd/MMM/yyyy') : '';
  return [date, who].filter(Boolean).join(' · ');
};

const listColumns = [
  colDef.uuid,
  {
    field: 'context_asu',
    headerName: 'Context ⚹ ASU',
    flex: 1,
    sortable: true,
    // Sort/filter by the rendered string so the column behaves like a
    // normal text column even though it's synthesised from two fields.
    valueGetter: (value, row) => {
      const asu = row?.asu_identifier;
      if (asu == null || asu === '') return '';
      return `${row?.identifier ?? '?'}⚹${asu}`;
    },
    renderCell: renderContextAsu,
  },
  standardColDef('parent_type', 'Type'),
  standardColDef('geometry_type', 'Category', 2),
  standardColDef('geometry_description', 'Description', 3),
  {
    field: 'updated',
    headerName: 'Updated',
    flex: 2,
    sortable: true,
    valueGetter: (value, row) => row?.updated_at || '',
    renderCell: renderUpdated,
  },
];

const MapComponent = ({ currData, parent }) => {
  const [query, setQuery] = useState(null);
  const [geometries, setGeometries] = useState([]);
  const [map, setMap] = useState(null);
  // const [ol3d, setOl3d] = useState(null);
  // const [is3D, setIs3D] = useState(false);
  const { loadAllData } = useDataLoader();
  const mapRef = useRef(null);

  useEffect(() => {
    if (currData && currData.uuid) {
      setQuery(`geom_contexts?context_uuid=eq.${currData.uuid}`);
    } else {
      setQuery('geom_contexts');
    }
  }, [currData]);

  useEffect(() => {
    if (query) {
      loadAllData(query, setGeometries);
    }
  }, [query]);

  // Initialize map once
  useEffect(() => {
    if (!mapRef.current) return;

    // Define and register EPSG:32635 (UTM Zone 35N)
    proj4.defs('EPSG:32635', '+proj=utm +zone=35 +datum=WGS84 +units=m +no_defs');
    register(proj4);

    // Convert center coordinates to EPSG:32635
    const centerUTM = proj.transform([25.64687372, 36.89245276], 'EPSG:4326', 'EPSG:32635');

    // Initialize the map with OpenLayers using UTM projection
    const newMap = new Map({
      target: mapRef.current,
      layers: [
        new TileLayer({
          source: new OSM(),
        }),
      ],
      view: new View({
        projection: 'EPSG:32635',
        center: centerUTM,
        zoom: 16,
        extent: [200000, 4000000, 800000, 4200000],
      }),
    });

    setMap(newMap);

    // Initialize OL-Cesium for 3D
    // const cesium3D = new OLCesium({
    //   map: newMap,
    //   target: mapRef.current
    // });
    // setOl3d(cesium3D);

    // Clean up on unmount
    return () => {
      // if (cesium3D) {
      //   cesium3D.setEnabled(false);
      // }
      newMap.setTarget(null);
      setMap(null);
      // setOl3d(null);
    };
  }, []);

  // Toggle 3D view
  // const toggle3D = () => {
  //   if (ol3d) {
  //     const new3DState = !is3D;
  //     ol3d.setEnabled(new3DState);
  //     setIs3D(new3DState);
  //   }
  // };

  // Update geometries on map when data changes
  useEffect(() => {
    if (!map || !geometries.length) {
      return;
    }

    // Remove existing vector layers
    const layers = map.getLayers().getArray();
    layers.forEach(layer => {
      if (layer instanceof VectorLayer) {
        map.removeLayer(layer);
      }
    });

    try {
      // Create GeoJSON features from geometries state
      const features = geometries
        .filter(item => item.geom && typeof item.geom === 'object')
        .map(item => ({
          type: "Feature",
          geometry: item.geom,
          properties: {
            id: item.uuid,
            type: item.geometry_type,
            parentType: item.parent_type,
            description: item.geometry_description
          }
        }));

      if (features.length === 0) {
        return;
      }

      const geojsonObject = {
        type: "FeatureCollection",
        features: features
      };

      // Create vector source and layer with styling
      const vectorSource = new VectorSource({
        features: new GeoJSON().readFeatures(geojsonObject, {
          dataProjection: 'EPSG:32635',
          featureProjection: 'EPSG:32635',
        }),
      });

      const vectorLayer = new VectorLayer({
        source: vectorSource,
        style: function(feature) {
          const type = feature.get('type');
          let fillColor = 'rgba(0, 123, 255, 0.3)'; // Default blue
          let styles = []; // Use array to return multiple styles for individual points
          
          if (type && type.toLowerCase().includes('elevations')) {
            // For elevation features, show Z coordinate as text
            const geometry = feature.getGeometry();
            fillColor = 'rgba(255, 255, 0, 0.4)'; // Light yellow

            if (geometry && geometry.getCoordinates && geometry.getType() === 'MultiPoint') {
              const coords = geometry.getCoordinates();
              
              // Create individual styles for each point in MultiPoint
              coords.forEach((point, index) => {
                if (point.length > 2) {
                  const zValue = point[2].toFixed(2);
                  let suffix = '';
                  
                  if (type.includes('Opening')) {
                    suffix = ' (open)';
                  } else if (type.includes('Closing')) {
                    suffix = ' (close)';
                  }
                  
                  styles.push(new Style({
                    geometry: new Point(point), // Create point geometry for this coordinate
                    image: new Circle({
                      radius: 3,
                      fill: new Fill({ color: '#000' }), // Black dot
                      stroke: new Stroke({ color: '#fff', width: 2 }) // White circle around it
                    }),
                    text: new Text({
                      text: `${zValue}m${suffix}`,
                      font: '11px Arial',
                      fill: new Fill({ color: '#000' }),
                      stroke: new Stroke({ color: '#fff', width: 2 }),
                      offsetY: -15
                    })
                  }));
                }
              });
              
              // Add the main polygon/multipoint style
              styles.unshift(new Style({
                fill: new Fill({ color: fillColor }),
                stroke: new Stroke({ color: '#333', width: 2 })
              }));
              
              return styles;
            }
          } else if (type && type.includes('Opening')) {
            fillColor = 'rgba(144, 238, 144, 0.6)'; // Light green
          } else if (type && type.includes('Closing')) {
            fillColor = 'rgba(255, 182, 193, 0.6)'; // Light red
          }
          
          return new Style({
            fill: new Fill({
              color: fillColor
            }),
            stroke: new Stroke({
              color: '#333',
              width: 2
            })
          });
        }
      });

      // Add the vector layer to the map
      map.addLayer(vectorLayer);

      // Zoom to the extent of the vector layer if features exist
      const vectorLayerExtent = vectorSource.getExtent();

      if (vectorSource.getFeatures().length > 0) {
        map.getView().fit(vectorLayerExtent, { 
          size: map.getSize(), 
          padding: [50, 50, 50, 50],
          maxZoom: 25
        });
      }

    } catch (error) {
      console.error('Error creating geometries:', error);
    }
  }, [map, geometries]);

  return (
    <>
      <div className="halfheight" id="map">
        {/* <button 
          onClick={toggle3D}
          style={{
            position: 'absolute',
            top: '10px',
            right: '10px',
            zIndex: 1000,
            padding: '8px 12px',
            backgroundColor: is3D ? '#007cba' : '#666',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer'
          }}
        >
          {is3D ? '2D' : '3D'}
        </button> */}
        <div
          ref={mapRef}
          style={{width:"100%", height:"100%", overflow:"hidden"}}>
        </div>
      </div>
      <div className="thirtyheight" id="geomtable" style={{overflow:"auto"}}>
        <ViewTable
          columns={listColumns}
          listTable={query}
        />
      </div>
    </>
  );
};

export default MapComponent;

