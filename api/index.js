const express = require('express');
const multer = require('multer');
const cors = require('cors');
const { createSafeRedirectProxy } = require('./safeProxy');
const { parseOrigins, corsDelegateFor } = require('./corsOrigins');
const path = require('path');
const fs = require('fs');
// Legacy image/PDF processing — disabled. The current pipeline handles
// JP2 conversion and PDF processing elsewhere; the POST '/' upload
// handler below is commented out for the same reason.
// const { convertImageToJP2 } = require('./imgProcessingJP2');
// const { convertPdf } = require('./docProcessingPDF');
const { createRouter: createIdigSyncRouter, startDrainLoop } = require('./idig-sync/routes');

const app = express();


// Cross-origin callers come from CORS_ALLOWED_ORIGINS, per deployment (#117).
const corsOrigins = parseOrigins(process.env.CORS_ALLOWED_ORIGINS);
console.log(corsOrigins.length
  ? `CORS allowed origins: ${corsOrigins.join(', ')}`
  : 'CORS_ALLOWED_ORIGINS is empty: no cross-origin requests allowed.');
app.use(cors(corsDelegateFor(corsOrigins)));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, '/files');
  }
});

const upload = multer({ storage: storage }).single('file');

// Legacy upload + JP2/PDF processing handler — disabled.
// The original implementation referenced an undefined `extension`
// variable and called convertImageToJP2/convertPdf, neither of which
// is part of the current pipeline. Left here, commented, as a record
// of the old contract until the replacement endpoint lands.
//
// app.post('/', async (req, res, next) => {
//   upload(req, res, function(err) {
//     if (err) {
//       console.error(err);
//       return res.status(500).json({ error: `Error uploading file: ${err.message}` });
//     }
//     const uuid = req.body.uuid;
//     if (req.file) {
//       let ext = path.extname(req.file.originalname);
//       let newFilename = `${uuid}${ext}`;
//       let oldPath = req.file.path;
//       let newPath = path.join('/files', newFilename);
//       const outputDir = path.join(__dirname, 'files_processed');
//       if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir);
//       try {
//         if (extension === '.jpg' || extension === '.jpeg' || extension === '.png') {
//           await convertImageToJP2(oldPath, path.join(outputDir, `${uuid}.jp2`));
//         } else if (extension === '.pdf') {
//           await convertPdf(filePath, outputDir, baseName);
//         } else {
//           return res.status(400).send('Unsupported file format');
//         }
//         res.status(200).send('Files processed successfully');
//       } catch (error) {
//         console.error(error);
//         res.status(500).send('Internal server error');
//       } finally {
//         fs.unlinkSync(oldPath);
//       }
//       fs.rename(oldPath, newPath, function(err) {
//         if (err) return res.status(500).json({ error: `Error renaming file: ${err.message}` });
//         res.json({ message: 'File uploaded and renamed successfully.', file: { ...req.file, filename: newFilename, path: newPath } });
//       });
//     } else {
//       res.status(400).json({ error: 'No file uploaded.' });
//     }
//   });
// });

app.use('/files', express.static('/files'));

// Proxy endpoint for loading public external content the browser can't fetch
// directly (CORS / mixed content). Hardened against SSRF — see safeProxy.js
// and #44. Only http/https, GET/HEAD, and public (non-internal) hosts.
app.use('/redirect', createSafeRedirectProxy());

// iDig <-> Postgres sync bridge. See api/idig-sync/README.md.
// Mounted at /idig-sync (NOT /api/idig-sync) to avoid colliding with
// the nginx /api/ rule that fronts PostgREST. Every route is gated by
// env-derived auth (IDIG_SYNC_API_TOKEN / IDIG_WEBHOOK_SECRET) and
// returns 503 when the relevant secret is unset, so this is safe to
// leave on even in deployments that don't use the bridge.
app.use('/idig-sync', createIdigSyncRouter());

// Optional periodic outbox drainer (no-op unless IDIG_DRAIN_INTERVAL_MS
// and the iDig push creds are all set).
startDrainLoop();

// Lightweight readiness probe used by docker-compose healthcheck.
// No auth, no DB call — just confirms the process is up.
app.get('/healthz', (req, res) => res.json({ ok: true }));

app.listen(3001, () => console.log('Api started on port 3001 (internal)'));
