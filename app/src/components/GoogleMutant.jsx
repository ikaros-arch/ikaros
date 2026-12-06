import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import GoogleMutant from 'leaflet.gridlayer.googlemutant';

const GoogleMutantLayer = ({ type = 'satellite' }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;

    // Create GoogleMutant layer. Instantiate the class directly instead of
    // relying on the global `L.gridLayer.googleMutant` factory, which the
    // plugin only registers when a global Leaflet (`window.L`) exists — not
    // the case in a bundled app.
    const googleLayer = new GoogleMutant({
      type: type, // Possible types: roadmap, satellite, hybrid, terrain
    });

    // Add the layer to the map
    map.addLayer(googleLayer);

    return () => {
      // Cleanup on unmount
      map.removeLayer(googleLayer);
    };
  }, [map, type]);

  return null; // As this is a custom layer control, no visual component is returned
};

export default GoogleMutantLayer;
