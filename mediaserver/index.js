const express = require('express');
const cors = require('cors');
const { createSafeRedirectProxy } = require('./safeProxy');
const { parseOrigins, corsDelegateFor } = require('./corsOrigins');
const { createMediaStatic, parseMediaDirs } = require('./mediaStatic');
const app = express();
const path = require('path');
const fs = require('fs');

// Cross-origin callers come from CORS_ALLOWED_ORIGINS, per deployment (#117).
const corsOrigins = parseOrigins(process.env.CORS_ALLOWED_ORIGINS);
console.log(corsOrigins.length
  ? `CORS allowed origins: ${corsOrigins.join(', ')}`
  : 'CORS_ALLOWED_ORIGINS is empty: no cross-origin requests allowed.');
app.use(cors(corsDelegateFor(corsOrigins)));

// Serve only the media folders listed in MEDIA_DIRS (comma-separated top-level
// folders under /files). /data also holds backups, the database data directory
// and other services' data, none of which may be public. See mediaStatic.js, #49.
const mediaDirs = parseMediaDirs(process.env.MEDIA_DIRS);
if (mediaDirs.length === 0) {
  console.warn('MEDIA_DIRS is empty: no media files will be served.');
} else {
  console.log(`Serving media folders: ${mediaDirs.join(', ')}`);
}
app.use(createMediaStatic({ root: '/files', dirs: mediaDirs }));

// Serve static files from the 'public' directory
app.use(express.static(path.join(__dirname, '3dhop')));

app.get('/3dviewer', (req, res) => {
  res.sendFile(path.join(__dirname, '3dhop', 'start.html'));
});
//app.use('/3dviewer', express.static(path.join(__dirname, '3dhop')));

// Proxy endpoint for loading public external content the browser can't fetch
// directly (CORS / mixed content). Hardened against SSRF — see safeProxy.js
// and #44. Only http/https, GET/HEAD, and public (non-internal) hosts.
app.use('/redirect', createSafeRedirectProxy());

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.listen(3001, () => console.log('Mediaserver started on port 3001 (internal)'));
