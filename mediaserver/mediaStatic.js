// Serve only allow-listed media folders from the media root. See #49.
//
// mediaserver mounts the host's /data as /files, and /data holds more than
// media (database backups, the Postgres data directory, raster originals,
// wiki data, ...). Only the top-level folders named in MEDIA_DIRS are served;
// every other request falls through to the remaining routes (3D viewer,
// health, /redirect) and ends as a 404.
//
// The allow-list is checked against the decoded, normalised path, so
// `iiif/../backups/x` (raw or %2F-encoded) is judged as `backups/x`.
//
// express.static follows symlinks, so a link such as `iiif/x -> ../backups`
// would otherwise serve a refused folder. Each request is therefore resolved
// to its real path, which must stay inside the real path of the allowed
// folder it was asked for. The allowed folder may itself be a symlink: that
// is the administrator's choice, made when MEDIA_DIRS was set.

'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');

/** Parse a comma-separated MEDIA_DIRS value into safe top-level folder names. */
function parseMediaDirs(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !s.includes('/') && !s.startsWith('.'));
}

/** True if `child` is `parent` or lies inside it (both already real paths). */
function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Middleware serving files under `root`, but only within the allowed folders. */
function createMediaStatic({ root, dirs }) {
  const allowed = new Set(dirs);
  const serve = express.static(root, { dotfiles: 'deny', index: false, redirect: false });

  return function mediaStatic(req, res, next) {
    let normalised;
    try {
      normalised = path.posix.normalize(decodeURIComponent(req.path));
    } catch {
      return res.sendStatus(400); // malformed percent-encoding
    }
    const topFolder = normalised.split('/')[1] || '';
    if (!allowed.has(topFolder)) return next();

    Promise.all([
      fs.promises.realpath(path.join(root, topFolder)),
      fs.promises.realpath(path.join(root, normalised)),
    ]).then(
      ([folder, target]) => (isInside(folder, target) ? serve(req, res, next) : next()),
      () => next(), // missing file or folder: nothing to serve here
    );
  };
}

module.exports = { createMediaStatic, parseMediaDirs };
