# api/idig-sync — automated iDig ↔ Postgres bridge

Replaces the interactive K25 `idig_to_postgres/migrate.py` workflow with a
server-resident, event-driven sync that runs inside the same Node API
container as the existing IKAROS proxy.

See `/memories/session/plan.md` for the full design (v2). At a glance:

```
                                pull (read-only)
   idig-server bare repos  ──────────────────────────►  Node bridge
   /var/idig-server/<proj>/<trench>/                       │
     refs/heads/main, surveys/<uuid>.survey                │
                                                           ▼
                                                   import.idig_<...>  (staging,
                                                                       ephemeral)
                                                           │
                                                           │ (JS upsert builder)
                                                           │
                                                           ▼
                                                       prod.*
                                                           │
                                                           ▼
                                                   audit.idig_sync_state
                                                   audit.idig_sync_log
                                                   audit.idig_survey_state

                                push (HTTP)
   import.idig_outbox  ──►  drainer  ──►  POST /idig/<proj>/<trench>
                            (SyncTrench)         (idig-server validates,
                                                  commits, returns SHA)
```

## Files

| File | Purpose |
|------|---------|
| `pushable.js` | Authoritative whitelist of fields the bridge may push back into iDig. Mirrored by a BEFORE INSERT trigger on `import.idig_outbox` (migration 022). |
| `surveyToRow.js` | Convert one iDig survey JSON object (`Map<string,string>`) into a row matching the K25 staging-table schema, applying the same type coercions as `migrate.py::convert_types`. |
| `gitReader.js` | Read survey blobs from the bare git repo using `isomorphic-git`. List surveys at HEAD, diff against previous commit, retrieve blob content + SHA. |
| `httpReader.js` | Same surface as `gitReader.js`, but reads from idig-server's HTTP API. Lets the bridge run on a different host from idig-server (over LAN, VPN, or HTTPS). `headCommit` hits the cheap `/versions` endpoint, so steady-state polling skips the full-trench transfer when nothing has changed; only the first sync after a real change pulls the full survey set. |
| `readers.js` | Tiny factory: returns `gitReader` (default) or `httpReader` based on the `IDIG_TRANSPORT` env var. `syncTrench.js` and `outboxDrainer.js` import the reader through here so the rest of the code is transport-agnostic. |
| `stagingLoader.js` | DROP/CREATE the per-trench `import.idig_<project>_<trench>` table; bulk-load rows via `pg-copy-streams`; ALTER `coveragealtitude` to `numrange` and `geom` to `geometry(GEOMETRYZ, 32635)`. |
| `definitions.js` | JS port of `import_definitions.py` — per-target spec objects (interface, event, feature, section, partition, artifact, osteology, image, context, sample) with column maps and conflict strategies. `getUpsertSpecs(importColumns)` returns the ordered list. |
| `inclusions.js` | JS port of `build_inclusions_expr` — emits the long `jsonb_strip_nulls(jsonb_build_object() || ...)` SQL expression for `prod.context_filldeposit.inclusions`. |
| `upsertRunner.js` | Pure-JS upsert engine. `buildUpsertSql(...)` stitches one INSERT...ON CONFLICT per target table; `runAll(client, ctx, specs)` executes them; `insertRelationships(client, ctx)` handles the four directional relationship arrays. Strategies: `preserve` / `merge` / `timestamp` / `always`. |
| `provenanceWriter.js` | Update `audit.idig_survey_state` with per-UUID blob SHAs and the last imported survey JSON (`last_survey` snapshot, used as BASE for push three-way merge), tombstone deletes, bump `audit.idig_sync_state.last_commit`, and append rows to `audit.idig_sync_log`. |
| `syncTrench.js` | Per-trench pull orchestrator. Compares `audit.idig_sync_state.last_commit` to current HEAD, classifies surveys, loads + enriches rows, runs the staging + upsert + provenance pipeline inside one Postgres transaction. |
| `config.js` | Env-var loader + singleton `pg.Pool`. Lazy: importing the module opens no connections. |
| `syncAll.js` | Walks `IDIG_SERVER_DIR/<project>/<trench>` for every dir containing a `HEAD` file and calls `syncTrench` for each. Used by `POST /run` (no body) and webhook fan-out. |
| `routes.js` | Express router mounted at `/idig-sync`. `GET /status`, `GET /errors`, `POST /run`, `POST /drain` (all bearer), `POST /webhook` (HMAC). Each route returns 503 when its secret env var is unset. Also exports `startDrainLoop()` for the optional periodic drainer. |
| `idigClient.js` | HTTP client for `idig-server`'s `POST /idig/:project/:trench` (basic auth, base64-encoded preferences). Used by the outbox drainer. |
| `outboxDrainer.js` | Consumes `import.idig_outbox`. Per (project, trench): re-reads HEAD, applies field patches in-memory, calls `idigClient.syncTrench`. Auto-rebases once on `pull`; marks `applied` / `stale-base` / `error`. |
| `cli.js` | Outbox producer. `node cli.js push --project P --trench T --uuid U --field K --value V [--drain]`, plus a bulk mode reading JSON from stdin or `--file`. Validates against `pushable.js` before insert. |

## Operational notes

* The bridge connects to Postgres as the `idig_sync` role (created by
  migration 022). Rotate its password before first use:

  ```sql
  ALTER ROLE idig_sync PASSWORD '<strong-secret>';
  ```

* Required env vars (read in `api/idig-sync/config.js`):

  | Var | Meaning |
  |-----|---------|
  | `IDIG_TRANSPORT` | `git` (default, filesystem) or `http` (idig-server API). |
  | `IDIG_SERVER_DIR` | Path to the bare git repos. Required when `IDIG_TRANSPORT=git`. |
  | `IDIG_BASE_URL` | HTTP base URL of `idig-server`. Required for the push path always, and for the pull path when `IDIG_TRANSPORT=http`. |
  | `IDIG_USER` / `IDIG_PASSWORD` | Basic-auth credentials. Need read access for `IDIG_TRANSPORT=http`; write access for the push path. |
  | `IDIG_HTTP_TIMEOUT_MS` | Optional. Per-request timeout for the HTTP reader (default 120000). |
  | `IDIG_WEBHOOK_SECRET` | HMAC secret shared with `idig-server`. |
  | `IDIG_SYNC_API_TOKEN` | Bearer token required on `POST /run`, `POST /drain`, `GET /status`, `GET /errors`. |
  | `IDIG_DRAIN_INTERVAL_MS` | Optional. Periodic drainer interval (ms). `0` disables. |
  | `IDIG_SYNC_PG_HOST` / `_PORT` / `_DB` / `_USER` / `_PASSWORD` | Postgres connection for the bridge. |

* `IDIG_TRANSPORT=http` lets the bridge run on a different machine
  from idig-server (over LAN, VPN, or HTTPS). When using it the
  `IDIG_SERVER_DIR` mount in `docker-compose.yml` can be omitted —
  the bridge never touches the filesystem on the iDig side.

* The bridge is pure Node — no Python runtime is required in the api
  container. The K25 `idig_to_postgres/` pipeline is kept on disk only
  as a reference implementation for the Phase 0 golden-diff harness
  (we snapshot the SQL it emits for Trench P and assert byte-equality
  against `upsertRunner.js` output).

* No prod.* row is ever DELETEd by the bridge in v1, even when an iDig
  UUID is removed. Tombstones live only in `audit.idig_survey_state`.

## Status

Implemented:
- Phase 2 (pull): `pushable.js`, `surveyToRow.js` (incl. cross-row
  `enrichRows`), `gitReader.js`, `stagingLoader.js`, `definitions.js`,
  `inclusions.js`, `upsertRunner.js`, `provenanceWriter.js`,
  `syncTrench.js`, `config.js`, `syncAll.js`, `routes.js` (mounted at
  `/idig-sync` in `api/index.js`).
- Phase 3 (webhook): idig-server fires `POST /idig-sync/webhook` on
  `StatusPushed` (HMAC-SHA256). Bridge syncs the affected trench in
  the background.
- Row-level error capture: `errorCatcher.js` + migration 023 +
  `GET /errors`.
- Phase 4 (push): `idigClient.js`, `outboxDrainer.js`, `cli.js`,
  `POST /drain`, optional `IDIG_DRAIN_INTERVAL_MS` poll loop.

Outstanding: Phase 0 golden-diff harness against the legacy Python
output for Trench P. See `/memories/session/plan.md`.
