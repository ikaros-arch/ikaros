#!/usr/bin/env node
/**
 * api/idig-sync/cli.js
 *
 * Producer end of the writeback path. Two modes:
 *
 *   1. push (single)
 *      $ node cli.js push \
 *          --project keros --trench "Kavos 1" \
 *          --uuid 1234-... \
 *          --field description --value "New text" \
 *          [--field phase --value "EBA II"] ...
 *          [--by alice]
 *
 *   2. push-bulk (JSON array on stdin or via --file)
 *      $ cat patches.json | node cli.js push-bulk [--by alice]
 *      patches.json:
 *        [
 *          { "project": "keros", "trench": "Kavos 1",
 *            "identifier_uuid": "1234-...",
 *            "field_patch": { "description": "...", "phase": "EBA II" } },
 *          ...
 *        ]
 *
 * Both modes:
 *   - Validate the field whitelist (assertPushable) before INSERT.
 *   - Resolve `base_commit` from audit.idig_sync_state for the trench.
 *   - INSERT into import.idig_outbox (status='pending').
 *   - Optionally trigger an immediate drain with --drain.
 *
 * Exit codes:
 *   0 success, 1 validation/argument error, 2 database error, 3 drain reported errors.
 */

'use strict';

const fs = require('node:fs');
const { getPool, load } = require('./config');
const { assertPushable, PUSHABLE_FIELDS } = require('./pushable');

// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { _: [], fields: [], values: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = true;
    } else {
      if (key === 'field') out.fields.push(next);
      else if (key === 'value') out.values.push(next);
      else out[key] = next;
      i++;
    }
  }
  return out;
}

function usage() {
  console.error(
    `Usage:
  node cli.js push --project P --trench T --uuid U --field K --value V [--field K --value V ...] [--by NAME] [--drain]
  node cli.js push-bulk [--file patches.json] [--by NAME] [--drain]

Pushable fields: ${PUSHABLE_FIELDS.join(', ')}`
  );
}

// ---------------------------------------------------------------------------
// Inserts
// ---------------------------------------------------------------------------

async function fetchBaseCommit(client, project, trench) {
  const { rows } = await client.query(
    `SELECT last_commit FROM audit.idig_sync_state
      WHERE project = $1 AND trench = $2`,
    [project, trench]
  );
  return rows[0]?.last_commit ?? null;
}

async function insertOne(client, { project, trench, uuid, fieldPatch, requestedBy }) {
  assertPushable(fieldPatch);
  const baseCommit = await fetchBaseCommit(client, project, trench);
  const { rows } = await client.query(
    `INSERT INTO import.idig_outbox
       (project, trench, identifier_uuid, field_patch, requested_by, base_commit)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)
     RETURNING id`,
    [project, trench, uuid, JSON.stringify(fieldPatch), requestedBy, baseCommit]
  );
  return rows[0].id;
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

async function modePush(args) {
  const { project, trench, uuid, fields, values } = args;
  if (!project || !trench || !uuid) {
    usage();
    process.exit(1);
  }
  if (fields.length === 0 || fields.length !== values.length) {
    console.error('cli: --field and --value must be paired and non-empty');
    process.exit(1);
  }
  const fieldPatch = {};
  for (let i = 0; i < fields.length; i++) fieldPatch[fields[i]] = values[i];

  const requestedBy = args.by || `cli:${process.env.USER || 'unknown'}`;
  const pool = getPool();
  const client = await pool.connect();
  try {
    const id = await insertOne(client, {
      project, trench, uuid, fieldPatch, requestedBy,
    });
    console.log(`outbox row ${id} queued (${project}/${trench} uuid=${uuid})`);
    return [id];
  } finally {
    client.release();
  }
}

async function readStdin() {
  return new Promise((resolve, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { buf += d; });
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', reject);
  });
}

async function modePushBulk(args) {
  let raw;
  if (args.file) {
    raw = fs.readFileSync(args.file, 'utf8');
  } else if (!process.stdin.isTTY) {
    raw = await readStdin();
  } else {
    console.error('cli: push-bulk requires --file or JSON on stdin');
    process.exit(1);
  }

  let patches;
  try { patches = JSON.parse(raw); }
  catch (e) {
    console.error(`cli: invalid JSON: ${e.message}`);
    process.exit(1);
  }
  if (!Array.isArray(patches)) {
    console.error('cli: bulk input must be a JSON array');
    process.exit(1);
  }

  const requestedBy = args.by || `cli:${process.env.USER || 'unknown'}`;
  const pool = getPool();
  const client = await pool.connect();
  const ids = [];
  try {
    for (const [i, p] of patches.entries()) {
      if (!p.project || !p.trench || !p.identifier_uuid || !p.field_patch) {
        console.error(`cli: entry #${i} missing required keys (project/trench/identifier_uuid/field_patch)`);
        process.exit(1);
      }
      const id = await insertOne(client, {
        project:    p.project,
        trench:     p.trench,
        uuid:       p.identifier_uuid,
        fieldPatch: p.field_patch,
        requestedBy,
      });
      ids.push(id);
    }
    console.log(`queued ${ids.length} outbox row(s): ${ids.join(', ')}`);
    return ids;
  } finally {
    client.release();
  }
}

async function maybeDrain() {
  // Lazy require so --no-drain users don't need iDig creds present.
  const { drainOutbox } = require('./outboxDrainer');
  const cfg = load();
  if (!cfg.idigBaseUrl || !cfg.idigUser || !cfg.idigPassword) {
    console.error('cli: --drain requested but IDIG_BASE_URL / IDIG_USER / IDIG_PASSWORD are not all set');
    process.exit(2);
  }
  const out = await drainOutbox({
    pool: getPool(),
    baseDir:      cfg.repoBase,
    idigBaseUrl:  cfg.idigBaseUrl,
    idigUser:     cfg.idigUser,
    idigPassword: cfg.idigPassword,
  });
  console.log(JSON.stringify(out, null, 2));
  return out.totals.errors === 0 && out.totals.staleBase === 0 ? 0 : 3;
}

// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || args.help) {
    usage();
    process.exit(cmd ? 1 : 0);
  }

  try {
    if (cmd === 'push')           await modePush(args);
    else if (cmd === 'push-bulk') await modePushBulk(args);
    else { usage(); process.exit(1); }
  } catch (e) {
    console.error(`cli: ${e.message}`);
    process.exit(2);
  }

  let exitCode = 0;
  if (args.drain) exitCode = await maybeDrain();

  // Close the pool so the process exits.
  await getPool().end();
  process.exit(exitCode);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(2);
  });
}
