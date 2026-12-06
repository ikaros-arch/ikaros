#!/bin/bash
# filepath: scripts/run-migrations.sh

set -e

DB_URL=${POSTGRES_URL:-"postgres://user:password@localhost:5432/dbname"}
MIGRATIONS_DIR="/migrations"

# Wait for the database: run right after a rebuild, the container can start
# while Postgres is still coming up, and then applies nothing (2026-10-25,
# migration 070). Give up after ~2 minutes rather than hang.
for i in $(seq 1 60); do
  pg_isready -q -d "$DB_URL" && break
  [ "$i" -eq 60 ] && { echo "Database not ready after 120 s; no migrations applied." >&2; exit 1; }
  echo "Waiting for the database ($i)..."
  sleep 2
done

# Ensure the audit.schema_migrations table exists
psql "$DB_URL" -v ON_ERROR_STOP=1 -f /ensure_migration_table.sql

for file in $(ls $MIGRATIONS_DIR/*.sql | sort); do
  filename=$(basename "$file")
  # Check if migration has already been applied
  if ! psql "$DB_URL" -tAc "SELECT 1 FROM audit.schema_migrations WHERE filename = '$filename'" | grep -q 1; then
    echo "Applying migration: $filename"
    # ON_ERROR_STOP: psql otherwise carries on past a failed statement and exits
    # 0, and the migration would be recorded as applied below.
    psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$file"
    # Read file content and escape single quotes for SQL
    content=$(sed "s/'/''/g" "$file")
    psql "$DB_URL" -c "INSERT INTO audit.schema_migrations (filename, content) VALUES ('$filename', '$content')"
  else
    echo "Skipping already applied migration: $filename"
  fi
done