#!/bin/bash
set -e
export PGPASSWORD=$POSTGRES_PASSWORD;
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
--Create database for Keycloak authentication and user management
  CREATE DATABASE keycloak;
--Create the database for general data, add the postgis extension and make the api schema for use by postgrest
  CREATE DATABASE data;
  \connect data;
  BEGIN;
    CREATE EXTENSION postgis;
    CREATE SCHEMA IF NOT EXISTS $API_SCHEMA;
--Create an anonymous user with read access to the API-schema tables and views
    CREATE ROLE $ANONYMOUS_ROLE NOLOGIN;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO $ANONYMOUS_ROLE;
--    GRANT SELECT ON ALL TABLES IN SCHEMA $API_SCHEMA TO $ANONYMOUS_ROLE;
--Create roles for PostgREST authentication
-- ADMIN ROLE
    CREATE ROLE admin NOLOGIN;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO admin;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA $API_SCHEMA TO admin;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA $API_SCHEMA TO admin;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA $API_SCHEMA TO admin;    
    GRANT CREATE ON SCHEMA $API_SCHEMA TO admin;

    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT ALL PRIVILEGES ON TABLES TO admin;
    
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT USAGE ON SEQUENCES TO admin;
    
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT EXECUTE ON FUNCTIONS TO admin;    

-- READ_WRITE ROLE
    CREATE ROLE read_write NOLOGIN;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO read_write;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA $API_SCHEMA TO read_write;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA $API_SCHEMA TO read_write;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA $API_SCHEMA TO read_write;

    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO read_write;
    
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT USAGE ON SEQUENCES TO read_write; 
    
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT EXECUTE ON FUNCTIONS TO read_write;

-- READ_ONLY ROLE
    CREATE ROLE read_only NOLOGIN;
    
    GRANT USAGE ON SCHEMA $API_SCHEMA TO read_only;
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT SELECT ON TABLES TO read_only;
    
    ALTER DEFAULT PRIVILEGES IN SCHEMA $API_SCHEMA
    GRANT USAGE ON SEQUENCES TO read_only;     
    GRANT SELECT ON ALL TABLES IN SCHEMA $API_SCHEMA TO read_only; 

-- PERSONA ROLES (graded access ladder)
-- These compose the base roles above. The tailored per-view write grants
-- and the prod.actor self-service RLS are applied by migration
-- scripts/schema-migration/keros/053_access_control_roles.sql, which runs
-- after the schema (and thus the api.* views) exist. Each user must be
-- assigned EXACTLY ONE matching Keycloak client role — see that migration.
-- "user"       Field recorder — inherits read_only SELECT baseline.
-- specialist   Finds + object/vessel analysis — inherits read_only.
-- superuser    Edits all api data (no DDL) — inherits read_write.
    CREATE ROLE "user" NOLOGIN;
    CREATE ROLE specialist NOLOGIN;
    CREATE ROLE superuser NOLOGIN;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO "user", specialist, superuser;
    GRANT read_only  TO "user", specialist;
    GRANT read_write TO superuser;

--Create the authenticator user for PostgREST
    CREATE ROLE $AUTHENTICATOR_ROLE LOGIN PASSWORD '$AUTHENTICATOR_PASSWORD' NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO $AUTHENTICATOR_ROLE;
    GRANT admin, read_write, read_only, "user", specialist, superuser, $ANONYMOUS_ROLE TO $AUTHENTICATOR_ROLE;  
--Role the raster-ingest worker's token maps to (raster-ingest/, #67)
    CREATE ROLE raster_ingest NOLOGIN;
    GRANT USAGE ON SCHEMA $API_SCHEMA TO raster_ingest;
    GRANT raster_ingest TO $AUTHENTICATOR_ROLE;
  COMMIT;

EOSQL

# Read-only login role for the Keros Chatbot MCP server (psycopg path).
# Skipped silently if CHATBOT_DB_PASSWORD is not set in the environment.
if [ -n "${CHATBOT_DB_PASSWORD:-}" ] && [ -f /docker-entrypoint-initdb.d/chatbot_role.sql ]; then
  PGPASSWORD=$POSTGRES_PASSWORD psql -v ON_ERROR_STOP=1 \
    --username "$POSTGRES_USER" --dbname "data" \
    -v "CHATBOT_DB_PASSWORD=$CHATBOT_DB_PASSWORD" \
    -f /docker-entrypoint-initdb.d/chatbot_role.sql
fi

# The schema, grants and vocabulary of a new deployment (#120), in file name
# order. Only the public release ships sql/schema/ (built by
# release/build-schema.sh); existing deployments get their schema from
# migrations instead, so on them this does nothing.
if [ -d /docker-entrypoint-initdb.d/schema ]; then
  for f in /docker-entrypoint-initdb.d/schema/*.sql; do
    echo "init.sh: loading $(basename "$f")"
    PGPASSWORD=$POSTGRES_PASSWORD psql -v ON_ERROR_STOP=1 -q \
      --username "$POSTGRES_USER" --dbname "data" -f "$f"
  done
fi
