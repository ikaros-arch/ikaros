import React, { useEffect, useState } from 'react';
import { useNavigate  } from 'react-router-dom';
import { geoJSON } from 'leaflet';
import { MapContainer, GeoJSON, Marker, Circle, useMap, TileLayer } from 'react-leaflet'
import Grid from '@mui/material/Grid';
import Autocomplete from '@mui/material/Autocomplete';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import Paper from "@mui/material/Paper";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import CardActionArea from '@mui/material/CardActionArea';
import AddIcon from '@mui/icons-material/Add';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import LocationSearchingIcon from '@mui/icons-material/LocationSearching';
import SettingsBackupRestoreIcon from '@mui/icons-material/SettingsBackupRestore';
import { useStore } from '@/stores/store';
import { makeRequest } from 'services/query';

function LocationMarker( {selectedItem, getLocation} ) {
  const [position, setPosition] = useState(null);
  const map = useMap();

  useEffect(() => {
    if (getLocation) {
      navigator.geolocation.getCurrentPosition((position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        setPosition([lat, lng]);
  
        //Set the view once position is updated
        map.flyTo([lat, lng], 15, { duration: 3 });
      });      
    }
  }, [map,getLocation]);

  useEffect(() => {
    if (selectedItem && selectedItem.geojson) {
      // Define temp GeoJSON layer
      const layer = geoJSON(JSON.parse(selectedItem.geojson));
      // Get the center of the layer
      const center = layer.getBounds().getCenter();
      //console.log(center); // Logs the centroid of the geometry
      map.flyTo([center.lat, center.lng], 17, { duration: 1 });
    }
  }, [selectedItem]);

  return position === null ? null : (
    <>
      <Marker position={position} />
      <Circle 
        center={position} 
        //radius={position.properties.accuracy}
      />    
    </>
  );
}


const SurveySelFeat = () => {
  console.log("Render AddFeature")
  const scapes = useStore(state => state.scape);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedLayer, setSelectedLayer] = useState(null);
  const [getLocation, setGetLocation] = useState(false);
  const setCurrData = useStore(state => state.setCurrFeat);
  const activeActor = useStore(state => state.activeActor);
  

  const [data, setData] = useState({
    feature_no: null,
    scape_uuid: null,
    recorded_by_uuid: null,
    updated_by_uuid: null
  });

// Set actor_uuid
  useEffect(() => {
    setData({ ...data, 'recorded_by_uuid': [activeActor?.uuid], 'updated_by_uuid': activeActor?.uuid })
  }, [activeActor]);

// Set scape_uuid for update on change in either map or dropdown
  useEffect(() => {
    setData({ ...data, 'scape_uuid': selectedItem?.uuid })
  }, [selectedItem]);

  useEffect(() => {
    console.log(data);
  }, [data]);  

  const navigate = useNavigate();

  const highlight = { color: 'green', weight: 3 }; 

  const handlePress = async (target) => {
    if (target === 'select') {
      const updateData = await makeRequest('post', `edit_feature`, data, { Prefer: "return=representation" });
      const getData = await makeRequest('get', `view_feature?uuid=eq.${updateData[0].uuid}`, {}, {});
      setCurrData(getData[0]);
      console.log(getData);
    }
    navigate('/surv_feature');
  };

  return (
    <Grid
      container
      spacing={1}
      sx={{
        padding: 1,
        paddingTop: '22px'
      }}>
      <Grid size={{ xs: 3, sm: 3, md: 3, lg: 2 }} sx={{
        order: {xs: 7, sm: 3 }
      }}>
        <Card >
          <CardActionArea>
          { !getLocation ?
            <CardContent onClick={() => setGetLocation(true)}>
              <LocationSearchingIcon sx={{ fontSize: 60 }} />                        
            </CardContent>
            :
            <CardContent onClick={() => setGetLocation(false)}>
              <MyLocationIcon sx={{ fontSize: 60 }} />                                 
            </CardContent>                
          }
          </CardActionArea>
        </Card>  
      </Grid>
      <Grid size={{ xs: 3, sm: 3, md: 3 }} sx={{
        order: { xs: 1 }
      }}>
          <TextField
            label="Feature ID"
            variant="outlined"
            id="feature_no"
            name="feature_no"
            fullWidth              
            value={data.feature_no || null}
            onChange={(event) => setData({ ...data, 'feature_no': event.target.value })} 
          />   
      </Grid>
      <Grid size={{ xs: 9, sm: 6, md: 6 }} sx={{
        order: { xs: 2 }
      }}>
        <Autocomplete
          disablePortal
          id="sel_scape"
          options={scapes}
          getOptionLabel={(option) => `${option.name} in ${option.parent}`}
          isOptionEqualToValue={(option, value) => option.uuid === value.uuid}
          value={selectedItem}
          onChange={(event, newValue) => {
            setSelectedItem(newValue);
          }}
          renderOption={(props, option) => (
            <li {...props} key={option.uuid}>
              {`${option.name} in ${option.parent}`}
            </li>
          )}   
          renderInput={(params) => <TextField {...params} label="Select scape" variant="outlined" />}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 12, md: 6, lg: 6 }} sx={{
        order: { xs: 5 }
      }} >
        <Paper 
          elevation={1}
          sx={{ 
            display: 'flex',
            justifyContent: 'center', 
            alignItems: 'center',
            width: '100%',
            height: '50vh'
          }}
        >
          <MapContainer 
            style={{ height: "100%", width: "100%" }}
            center={[37.109, 25.494]} 
            zoom={15} 
            scrollWheelZoom={true}
          >
            <TileLayer
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              attribution="Map data &copy; Esri"
            />
            {scapes.map((option) => (
              option.geojson &&
              <GeoJSON 
                key={option.uuid} 
                data={JSON.parse(option.geojson)}
                style={selectedItem === option ? highlight : null} // Highlight if selected
                onEachFeature={(feature, layer) => {
                  layer.on({
                    click: (e) => {
                      if (selectedLayer) {
                        selectedLayer.setStyle({color: '', weight: ''}); // Reset style of previous selected polygon
                      }
                      layer.setStyle(highlight); // Highlight current clicked polygon
                      setSelectedLayer(layer); // Replace the previously selected layer
                      setSelectedItem(option); // Set item as selected
                    },
                  });
                }}                  
              />
            ))}
            <LocationMarker selectedItem={selectedItem} getLocation={getLocation} />
          </MapContainer>
        </Paper>  
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 6, lg: 6 }} sx={{
        order: { xs: 7 }
      }}>
        <Card >
          <CardActionArea>
            <CardContent 
              onClick={() => handlePress('back')} >
              <SettingsBackupRestoreIcon sx={{ fontSize: 60 }} />
              <Typography gutterBottom variant="h5" component="p">
                Go back
              </Typography>                  
            </CardContent>
          </CardActionArea>
        </Card>        
      </Grid>
      <Grid size={{ xs: 6, sm: 6, md: 6, lg: 6 }} sx={{
        order: { xs: 8, sm: 7 }
      }}>
        <Card >
          <CardActionArea>
            <CardContent onClick={() => handlePress('select')}>
              <AddIcon sx={{ fontSize: 60 }} />
              <Typography gutterBottom variant="h5" component="p">
                Add Feature
              </Typography>
            </CardContent>
          </CardActionArea>
        </Card> 
      </Grid>
    </Grid>
  );
};

export default SurveySelFeat;
