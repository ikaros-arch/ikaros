import React, { useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { createQrDetector } from 'services/qrScanner';

/** How often a frame is examined. Fast enough to feel instant, light on an iPad. */
const FRAME_MS = 150;

/**
 * Live camera QR scanning. Calls `onCode(rawValue)` for every code seen on
 * every examined frame; de-duplicating a code held in view is the scan
 * session's job (scanReducer's repeat window), not the camera's.
 *
 * Prefers the back camera. The stream is stopped when `active` turns false or
 * the component unmounts, so the camera light goes off with it.
 *
 * Needs a secure context (HTTPS, or localhost) — getUserMedia is not
 * available otherwise, and the error says so.
 */
const QrCamera = ({ active, onCode }) => {
  const videoRef = useRef(null);
  const onCodeRef = useRef(onCode);
  const [error, setError] = useState(null);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (!active) return undefined;
    let stream;
    let timer;
    let stopped = false;

    const start = async () => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser gives no camera access here. The app must be opened over HTTPS.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped) return;
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();
        const detector = createQrDetector();
        const tick = async () => {
          if (stopped) return;
          if (video.readyState >= 2) {
            try {
              const codes = await detector.detect(video);
              for (const code of codes) onCodeRef.current?.(code.rawValue);
            } catch (e) {
              console.warn('QR detect failed on a frame:', e);
            }
          }
          timer = setTimeout(tick, FRAME_MS);
        };
        tick();
      } catch (e) {
        setError(e?.name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site in the browser settings.'
          : `Could not start the camera: ${e?.message ?? e}`);
      }
    };
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [active]);

  if (!active) return null;
  return (
    <Box sx={{ position: 'relative', width: '100%', maxWidth: 480 }}>
      <video
        ref={videoRef}
        playsInline
        muted
        style={{ width: '100%', borderRadius: 4, background: '#000', display: error ? 'none' : 'block' }}
      />
      {error && <Typography color="error" variant="body2">{error}</Typography>}
    </Box>
  );
};

export default QrCamera;
