[![DOI](https://zenodo.org/badge/966406357.svg)](https://doi.org/10.5281/zenodo.15219180)

# IKAROS Recording Platform

IKAROS is a web-based recording system for archaeological fieldwork and cultural heritage. It runs
on your own server, with everything defined in `docker-compose.yml`:
- a React app, which works on tablets in the trench;
- a PostgreSQL/PostGIS database, served to the app through PostgREST;
- sign-in through Keycloak;
- high-resolution images over IIIF.

**Modules.** Each deployment chooses its modules at build time with `IKAROS_MODULES`:

| Module | What it records | Schema in this release |
|---|---|---|
| `excavation` | Trenches, contexts and stratigraphy, finds, bags, objects and vessels, samples, photos, plans and photogrammetry, rasters | yes |
| `survey` | Survey units and finds | no |
| `mima` | Museum and collection records | no |

This release ships the **excavation** schema. The frontend code of the other modules is
included, but their database schemas will come in later releases.

## Services

| Service | Role | Compose profile |
|---|---|---|
| `postgres` | PostgreSQL 16 with PostGIS; loads the schema on first start | `db`, `prod` |
| `postgrest` | REST API over the `api` schema, served at `/api/` | `prod` |
| `keycloak` | Sign-in and user roles, at `/auth/` | `prod` |
| `ikaros-prod` | The web app, built and served by nginx | `prod` |
| `ikaros-dev` | The web app on the Vite dev server, for development | `dev` |
| `storage-api` | Photo and media uploads, at `/upload/` | `prod` |
| `iipimage` | IIIF image server for photos, at `/iiif/` | `api`, `dev` |
| `api` | PDF and image processing | `prod` |
| `npm` | Nginx Proxy Manager: TLS certificates and routing | `prod` |
| `pgadmin` | Database administration, at `/pgadmin/` | `db`, `prod` |
| `postgres-backup` | Scheduled database backups with retention tiers | `prod` |
| `mediaserver` | Media files, link previews and the 3D viewer, at `/resources/` | `mediaserver` |
| `titiler`, `raster-files`, `raster-ingest` | GeoTIFF upload, conversion to COG and map tiles | `rasters` |

## Deploying an excavation project

You need:
- a Linux server with Docker and Docker Compose (x86_64 or arm64);
- a domain name pointing at the server;
- ports 80 and 443 open to the internet.

HTTPS isn't optional: sign-in, the camera and Web Bluetooth all need it.

### 1. Configure

```bash
git clone https://github.com/ikaros-arch/ikaros.git && cd ikaros
cp .env.template .env
```

Work through `.env`; the comments explain each setting. At least:
- **Every password:** replace each `changeme` and `replace-me`.
- **Your domain:** replace `example.org` in `IKAROS_DOMAIN`, `IKAROS_DB_API`, `KC_HOSTNAME`,
  `KC_HOSTNAME_ADMIN` and `IIIF_BASE_URL`.
- **Modules:** `IKAROS_MODULES=["excavation"]`.
- **Branding:** `IKAROS_TITLE`, `IKAROS_DESCRIPTION`, and `IKAROS_APP` for the icons. Put your
  own icons in a folder under `app/public/` and name the folder there; the default is a generic
  trowel.
- **Profiles:** `COMPOSE_PROFILES=prod` for a production server. Add `mediaserver` or
  `rasters` if you need them.
- **On arm64:** set `POSTGRES_IMAGE=nickblah/postgis:16-postgis-3.6` if you use
  `docker compose` directly (the `make` targets choose it for you).

### 2. Create the database

```bash
docker compose --profile db up -d postgres
docker compose logs -f postgres
```

On first start, with an empty `POSTGRES_DATA` folder, `sql/init.sh`:
- creates the `data` and `keycloak` databases, the roles and the `postgis` extension;
- loads `sql/schema/`: the schema, the grants and a starter vocabulary.

Wait for `database system is ready to accept connections` after the schema files.

The script runs only once. To start over, stop `postgres` and empty the data folder.

### 3. Start the services

```bash
docker compose up -d --build
```

This builds the app with the settings in `.env`. Build-time settings (anything starting with
`IKAROS_`) only take effect after a rebuild.

The IIIF image server isn't in the `prod` profile yet. Start it by name, once; it then
restarts with the server:

```bash
docker compose up -d iipimage
```

The `make` targets wrap the same commands and pick the right PostGIS image for the server's
architecture (`make help` lists them).

### 4. Route and secure the domain

Open Nginx Proxy Manager on port 81 of the server. Its first login is `admin@example.com` /
`changeme`; change it straight away, and keep port 81 closed to the internet. Then:
1. **Add a proxy host** for your domain, forwarding to `ikaros-prod`, port 80.
2. **Request a Let's Encrypt certificate** for it on the SSL tab, and force SSL.
3. **Route the services:** paste `scripts/nginx/npm_advanced_config_template` into the host's
   Advanced tab. It routes `/api/`, `/auth/`, `/upload/`, `/iiif/`, `/pgadmin/` and
   `/resources/` to their containers.

### 5. Set up Keycloak

Sign in to `https://<your-domain>/auth/` with `KC_BOOTSTRAP_ADMIN_USERNAME` and
`KC_BOOTSTRAP_ADMIN_PASSWORD`. Then follow [docs/keycloak.md](docs/keycloak.md). It covers:
- the realm and the clients;
- the five roles, from `read_only` to `admin`;
- the realm key, which PostgREST needs in `PGRST_JWT_SECRET`.

After changing `PGRST_JWT_SECRET`, recreate `postgrest` and `storage-api`.

### 6. First sign-in

Give yourself the `admin` role in Keycloak, sign in to the app, and add yourself as a person
under **Vocabulary > Actor**, with the same email address as your Keycloak account. Then set up
your project, its areas and trenches, and the people who will record.

The starter vocabulary comes from the Keros Project. Adapt it under **Vocabulary** before
recording starts. Some column defaults refer to terms by uuid, so edit terms rather than
deleting and recreating them.

## Not included in this release

`docker-compose.yml` defines some services whose code isn't published yet. Leave their profiles
out of `COMPOSE_PROFILES`:
- `chatbot`, a read-only question-answering service over the database;
- `keros`, a documentation wiki behind Keycloak.

**Label printing** needs a companion app that isn't published yet. IKAROS renders bag labels
itself, with a preview in the app, and hands the finished image to the companion, which prints
it on a Niimbot printer over Bluetooth. The companion runs as its own container (`niimprint`)
and the app reaches it at `/niimprint/`. Without it, everything else works, but **Print** shows
a page saying the print companion isn't running.

The native iOS app isn't published either.

## Known limitations

- **Images aren't access-controlled:** anyone who knows an image's IIIF URL can view it.
  Rasters already check the user's token.
- **Coordinates:** geometry columns use SRID 32635 (UTM zone 35N). Changing it needs a
  migration of the six geometry columns.
- **IIIF manifests:** `api.view_iiif_manifest` builds URLs on `https://example.org/iiif/`. Edit
  the view to use your own host.
- **Default project:** new accounts default to one project in `prod.actor.settings`, and
  `api.list_relationships` is filtered to it. Update both to your project's uuid.
- **iDig sync:** the `api` service has an iDig sync bridge, but its database queue isn't in this
  schema, so iDig write-back doesn't work on a new database.

## Development and contributions

IKAROS is developed in a private repository. Each release is published here as a single commit,
with a DOI version on Zenodo.

Issues and pull requests are welcome. A pull request is applied to the development repository
as a patch, credited to you, and reaches this repository with the next release, so it won't be
merged here directly.

## Citing and licence

If you use IKAROS in research, please cite it: [CITATION.cff](CITATION.cff) has the details,
and each release has a DOI under [10.5281/zenodo.15219180](https://doi.org/10.5281/zenodo.15219180).

IKAROS is free software under the [GNU General Public License v3.0 or later](LICENSE).
