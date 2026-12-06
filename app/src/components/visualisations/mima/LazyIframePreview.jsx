import React, { useState, useEffect } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import CardMedia from '@mui/material/CardMedia';
import DescriptionIcon from '@mui/icons-material/Description';
import LanguageIcon from '@mui/icons-material/Language';
import ViewInArIcon from '@mui/icons-material/ViewInAr';

const ICONS = {
  documents: DescriptionIcon,
  links: LanguageIcon,
  threed: ViewInArIcon,
};

const LazyIframePreview = ({
  type,              // 'documents' | 'links'
  expanded,
  single = false,
  src,
  iframeHeight = 500,
  placeholderHeight = 140,
  iframeAlt
}) => {
  const [shouldLoad, setShouldLoad] = useState(single);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  useEffect(() => {
    if (expanded && !shouldLoad) setShouldLoad(true);
  }, [expanded, shouldLoad]);

  if (!src) return null;

  const Icon = ICONS[type] || DescriptionIcon;

  return (
    <>
      {!expanded && (
        <Box
          sx={{
            height: placeholderHeight,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            bgcolor: 'action.hover'
          }}>
          <Icon fontSize="large" color="action" />
        </Box>
      )}
      {expanded && (
        <Box sx={{
          position: "relative"
        }}>
          {!iframeLoaded && (
            <Box
              sx={{
                height: iframeHeight,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}>
              <CircularProgress />
            </Box>
          )}
            {shouldLoad && (
              <CardMedia
                component="iframe"
                height={iframeHeight}
                width="100%"
                src={src}
                frameBorder="0"
                alt={iframeAlt}
                sx={{ display: iframeLoaded ? 'block' : 'none' }}
                onLoad={() => setIframeLoaded(true)}
              />
            )}
        </Box>
      )}
    </>
  );
};

export default LazyIframePreview;
