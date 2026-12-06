/**
 * gitReader.js
 *
 * Read-only access to idig-server's bare git repos.
 *
 * Each trench lives at `$IDIG_SERVER_DIR/<project>/<trench>/` as a
 * bare repo whose `main` branch tracks survey content. Files of
 * interest:
 *   - `surveys/<uuid>.survey`  -- one survey per file, JSON object
 *   - `Preferences.json`       -- field definitions / iDig metadata
 *   - `attachments/...`        -- binary blobs (handled separately)
 *
 * This module wraps `isomorphic-git` so the same code can run in the
 * Node API container without shelling out to /usr/bin/git. Keeping it
 * thin lets us swap in a child-process git later if we need features
 * isomorphic-git lacks (e.g. server-side filters).
 *
 * NOTE: every public function is async and never mutates the repo.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

let git;
try {
  // eslint-disable-next-line global-require
  git = require('isomorphic-git');
} catch (_) {
  // Lazy import: the package may not be installed yet during early
  // bring-up of this module. Throwing here on require time would crash
  // the entire api container, so we defer to first use.
  git = null;
}

function ensureLib() {
  if (!git) {
    throw new Error(
      "gitReader: 'isomorphic-git' is not installed. Run `npm install` " +
      "in api/ after pulling the dependency update."
    );
  }
}

/**
 * Resolve a (project, trench) pair to its on-disk repo dir.
 * @param {string} baseDir - e.g. process.env.IDIG_SERVER_DIR
 */
function trenchDir(baseDir, project, trench) {
  if (!baseDir) throw new Error('gitReader: baseDir is required');
  return path.join(baseDir, project, trench);
}

/**
 * Return the current commit SHA of `refs/heads/main` (or HEAD).
 * @returns {Promise<string|null>} 40-char SHA, or null if the repo is empty.
 */
async function headCommit({ baseDir, project, trench }) {
  ensureLib();
  const dir = trenchDir(baseDir, project, trench);
  try {
    return await git.resolveRef({ fs, dir, gitdir: dir, ref: 'HEAD' });
  } catch (e) {
    if (e && /could not resolve|ENOENT/i.test(String(e.message))) return null;
    throw e;
  }
}

/**
 * Walk the tree at `commit` and return an array of every survey blob:
 *   [{ uuid, blobSha, path }]
 *
 * `uuid` is parsed from the filename (`surveys/<uuid>.survey`).
 * `blobSha` is the git object SHA of the file, used for cheap
 * unchanged-detection (see `classifySurveys`).
 *
 * @returns {Promise<Array<{uuid:string, blobSha:string, path:string}>>}
 */
async function listSurveys({ baseDir, project, trench, commit }) {
  ensureLib();
  const dir = trenchDir(baseDir, project, trench);

  const out = [];
  // TREE walker is the cheapest way to enumerate without checking out.
  await git.walk({
    fs,
    dir,
    gitdir: dir,
    trees: [git.TREE({ ref: commit })],
    map: async (filepath, [entry]) => {
      if (!entry) return;
      if (!filepath.startsWith('surveys/') || !filepath.endsWith('.survey')) return;
      if ((await entry.type()) !== 'blob') return;
      const oid = await entry.oid();
      const uuid = path.basename(filepath, '.survey');
      out.push({ uuid, blobSha: oid, path: filepath });
    },
  });
  return out;
}

/**
 * Read the raw bytes of `Preferences.json` at the given commit.
 * Returns null if the file isn't present in that tree (older repos
 * sometimes lack one). Used by the outbox drainer to round-trip the
 * preferences blob unchanged through SyncTrench.
 *
 * @returns {Promise<Buffer|null>}
 */
async function readPreferences({ baseDir, project, trench, commit }) {
  ensureLib();
  const dir = trenchDir(baseDir, project, trench);
  try {
    const { blob } = await git.readBlob({
      fs, dir, gitdir: dir, oid: commit, filepath: 'Preferences.json',
    });
    return Buffer.from(blob);
  } catch (e) {
    if (e && /NotFoundError|could not find|ENOENT/i.test(String(e.message))) return null;
    throw e;
  }
}

/**
 * Read the JSON contents of a single survey blob by SHA.
 * @returns {Promise<Record<string,string>>}
 */
async function readSurvey({ baseDir, project, trench, blobSha }) {
  ensureLib();
  const dir = trenchDir(baseDir, project, trench);
  const { blob } = await git.readBlob({
    fs,
    dir,
    gitdir: dir,
    oid: blobSha,
  });
  const text = Buffer.from(blob).toString('utf8');
  return JSON.parse(text);
}

/**
 * Compare a fresh listing against `import.idig_survey_state` and
 * classify each UUID as added / changed / unchanged / deleted.
 *
 * The `previousState` argument is a Map<uuid, blobSha> built by the
 * caller from a SELECT against import.idig_survey_state where
 * last_status = 'present'.
 *
 * @param {Array<{uuid,blobSha}>} current
 * @param {Map<string,string>} previousState
 * @returns {{
 *   added:    Array<{uuid,blobSha}>,
 *   changed:  Array<{uuid,blobSha}>,
 *   unchanged:Array<{uuid,blobSha}>,
 *   deleted:  string[],
 * }}
 */
function classifySurveys(current, previousState) {
  // Normalise UUID case at the boundary. Postgres' uuid type stores
  // and returns canonical lowercase, so previousState (loaded from
  // audit.idig_survey_state) is lowercase; current entries may be
  // uppercase (bare-repo filenames are uppercase, idig-server's
  // patch.id is uppercase). Without this, every UUID looks "added"
  // every sync.
  const lcPrev = new Map();
  for (const [k, v] of previousState) lcPrev.set(String(k).toLowerCase(), v);

  const seen = new Set();
  const added = [];
  const changed = [];
  const unchanged = [];

  for (const s of current) {
    const lc = String(s.uuid).toLowerCase();
    seen.add(lc);
    const prev = lcPrev.get(lc);
    if (prev === undefined) added.push(s);
    else if (prev === s.blobSha) unchanged.push(s);
    else changed.push(s);
  }

  const deleted = [];
  for (const k of lcPrev.keys()) {
    if (!seen.has(k)) deleted.push(k);
  }
  return { added, changed, unchanged, deleted };
}

module.exports = {
  trenchDir,
  headCommit,
  listSurveys,
  readSurvey,
  readPreferences,
  classifySurveys,
};
