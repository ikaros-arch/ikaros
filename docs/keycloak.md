# Setting up Keycloak for IKAROS

IKAROS signs users in with [Keycloak](https://www.keycloak.org/), which `docker-compose.yml`
runs at `https://<your-domain>/auth/`. No realm ships with IKAROS: each project sets up its
own. This page lists what IKAROS needs from it. How users sign up (self-registration, Google,
ORCID, an institution's login) is up to you.

The names below are examples. Whatever you choose goes into `.env`; the variable is named at
each step.

## 1. Realm

Create a realm for the project, e.g. `ikaros`. Set its name in `IKAROS_PROD_KC_REALM` (and
`IKAROS_DEV_KC_REALM` if you run the dev profile, usually against a realm of its own).

## 2. Login client (the web app)

**Clients > Create client**, OpenID Connect, e.g. `ikaros-app`, set in `IKAROS_PROD_KC_CLIENT`:

| Setting | Value |
|---|---|
| Client authentication | Off (a public client: the browser can't keep a secret) |
| Standard flow | On |
| Direct access grants | Off |
| Valid redirect URIs | `https://<your-domain>/*` |
| Valid post logout redirect URIs | `https://<your-domain>/*` |
| Web origins | `https://<your-domain>` |

Keep **Full scope allowed** on (client > Client scopes > Dedicated scope), so the roles of the
role client (next step) are included in this client's tokens.

## 3. Role client and roles

IKAROS's access levels are Postgres roles, and Keycloak tells PostgREST which one a user has
through a **client role**. Put the roles on a client of their own, e.g. `ikaros`. It needs no
login settings of its own; it only holds the roles. You can also put them on the login client.

Set the client's name in two places, which must agree:
- `IKAROS_KC_ROLE_CLIENT=ikaros` (the web app reads the user's role from it);
- `PGRST_ROLE_CLAIM_KEY='$.resource_access.ikaros.roles[0]'` (PostgREST and storage-api).

Create these client roles on it. The names must be exactly the Postgres role names, which
`sql/init.sh` creates:

| Client role | Who | May |
|---|---|---|
| `read_only` | viewers | see everything, change nothing |
| `user` | field recorders | record contexts and stratigraphy, finds, bags and media |
| `specialist` | finds specialists | edit objects and vessels, plus finds, bags and media |
| `superuser` | project managers | edit all data, including project structure and vocabularies |
| `admin` | administrators | everything, including schema changes and restoring from the audit log |

**Give each user exactly one of these roles.** PostgREST uses the first role in the token, so a
second role would make the user's access depend on the order Keycloak lists them in. A user
with none is shown "no access privileges".

The default **roles** client scope already puts client roles into the token as
`resource_access.<client>.roles`; nothing needs adding.

## 4. Email: linking a login to a person

The app finds the signed-in user's record in `prod.actor` by **email address**, so:
- every user needs an email address in Keycloak (the default **email** scope sends it);
- each user needs a row in `prod.actor` with the same address. Add it under Vocabulary > Actor.

## 5. Token signature

PostgREST and storage-api check tokens against the realm's public keys, with no call to
Keycloak:
- set `PGRST_JWT_SECRET` to the realm's JWKS, from
  `https://<your-domain>/auth/realms/<realm>/protocol/openid-connect/certs`;
- after a key rotation, update it and recreate both `postgrest` and `storage-api`.

## 6. Anonymous access (optional)

With `IKAROS_ANONYMOUS_ACCESS=true`, visitors who aren't signed in can browse read-only. Their
requests run as the Postgres role in `PGRST_DB_ANON_ROLE` (default `anonymous`).

## 7. Raster ingest (optional, `rasters` profile)

The raster-ingest worker signs in as a service account:
1. **Clients > Create client**, e.g. `ikaros-raster-ingest`. Set:
   - Client authentication: On;
   - Service accounts roles: On;
   - Standard flow: Off.
2. On the role client, create the client role `raster_ingest`.
3. In the new client's **Service account roles** tab, assign `raster_ingest` as its only role
   on the role client.
4. In `.env`, set:
   - `RASTER_INGEST_CLIENT_ID`;
   - `RASTER_INGEST_CLIENT_SECRET`, from the client's Credentials tab;
   - `RASTER_INGEST_TOKEN_URL`, which is
     `https://<your-domain>/auth/realms/<realm>/protocol/openid-connect/token`.

## Checking it

Sign in, then open **Settings**. The token section shows the realm, both clients and the roles
the token carries. It should show exactly one role on the role client.
