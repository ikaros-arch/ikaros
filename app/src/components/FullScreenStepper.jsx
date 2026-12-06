import React, { useState } from 'react';
import { isMobile } from 'react-device-detect';
import BottomNavigation from '@mui/material/BottomNavigation';
import BottomNavigationAction from '@mui/material/BottomNavigationAction';
import Paper from '@mui/material/Paper';
import Grid from '@mui/material/Grid';
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import CardActionArea from '@mui/material/CardActionArea';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import NavigateBeforeIcon from '@mui/icons-material/NavigateBefore';
import SaveIcon from '@mui/icons-material/Save';
import ClearIcon from '@mui/icons-material/Clear';

const MobileNavigation = ({ steps, currentStep, handleNext, handleCancel, handlePrevious }) => {

  return (
    <Paper sx={{ position: 'fixed', bottom: 0, left: 0, right: 0 }} style={{zIndex:1190}}  elevation={3}>
      <BottomNavigation showLabels>
        <BottomNavigationAction
          label="Previous"
          onClick={handlePrevious}
          disabled={currentStep === 0}
        />
        <BottomNavigationAction label="Cancel" onClick={handleCancel} />
        <BottomNavigationAction
          label={currentStep === steps.length - 1 ? 'Save' : 'Next'}
          onClick={handleNext}
          disabled={steps[currentStep].isNextDisabled?.()}
        />
      </BottomNavigation>
    </Paper>
  );
};

const DesktopNavigation = ({ steps, currentStep, handleNext, handleCancel, handlePrevious }) => {

  return (
    <Grid
      container
      spacing={1}
      sx={{
        padding: 1,
        paddingTop: '22px'
      }}>
      <Grid size={{ xs: 4, lg: 5 }} >
        <Card >
          <CardActionArea>
            <CardContent 
              onClick={handlePrevious} >
              <NavigateBeforeIcon />
              <Typography gutterBottom variant="subtitle1" >
                Previous
              </Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      </Grid>
      <Grid size={{ xs: 4, lg: 2 }} >
        <Card >
          <CardActionArea>
            <CardContent onClick={handleCancel}>
              <ClearIcon />
              <Typography gutterBottom variant="subtitle1" >
                Cancel
              </Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      </Grid>
      <Grid size={{ xs: 4, lg: 5 }}>
        <Card >
          <CardActionArea>
            <CardContent 
              onClick={handleNext}
              disabled={steps[currentStep].isNextDisabled?.()}
            >
              {currentStep === steps.length - 1 ? <SaveIcon /> : <NavigateNextIcon />}
              
              <Typography gutterBottom variant="subtitle1" >
                {currentStep === steps.length - 1 ? 'Save' : 'Next'}
              </Typography>
            </CardContent>
          </CardActionArea>
        </Card>
      </Grid>
    </Grid>
  );
};

const FullScreenStepper = ({ steps, parent, parentId, onSave, onCancel }) => {
  const [currentStep, setCurrentStep] = useState(0);

  const handleNext = () => {
    if (currentStep < steps.length - 1) {
      setCurrentStep((prev) => prev + 1);
    } else {
      onSave(); // Save action when on the last step
    }
  };

  const handlePrevious = () => {
    if (currentStep > 0) {
      setCurrentStep((prev) => prev - 1);
    }
  };

  const handleCancel = () => {
    onCancel();
  };

  return (
    <Box
      className="w3-card-4 w3-light-grey"
      sx={{
        width: isMobile ? '100vw' : '100%',
        height: isMobile ? '100vh' : '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        backgroundColor: 'white',
        position: isMobile ? 'absolute' : 'relative',
        top: isMobile ? 0 : 'unset',
        left: isMobile ? 0 : 'unset',
        zIndex: isMobile ? 1201 : 'auto', // Ensure zIndex is above 1500 for mobile
      }}
    >
      {/* Step Content */}
      <Box
        sx={{
          flex: 1,
          overflowY: 'auto',
          padding: 2,
          mb: isMobile ? '80px' : 0 // Add margin bottom for mobile navigation bar
        }}
      >
        {steps[currentStep].content({ parent, parentId })}
      </Box>
      { isMobile ?
      <MobileNavigation steps={steps} currentStep={currentStep} handleNext={handleNext} handleCancel={handleCancel} handlePrevious={handlePrevious} /> :
      <DesktopNavigation steps={steps} currentStep={currentStep} handleNext={handleNext} handleCancel={handleCancel} handlePrevious={handlePrevious} />
      }
    </Box>
  );
};

export default FullScreenStepper;