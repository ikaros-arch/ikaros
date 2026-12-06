#!/bin/bash

# Usage: ./restore_sql_to_new_db.sh [sql_file]
# Accepts plain .sql or gzipped .sql.gz dumps. If no argument is given,
# prompt the user to pick one from the current directory.

set -e

# Prompt for a dump file if not provided
if [ -z "$1" ]; then
  shopt -s nullglob
  FILES=(*.sql *.sql.gz)
  shopt -u nullglob
  if [ ${#FILES[@]} -eq 0 ]; then
    echo "No .sql or .sql.gz files found in $(pwd)."
    exit 1
  fi
  echo "Available dump files in current directory:"
  select SQL_FILE in "${FILES[@]}"; do
    if [ -n "$SQL_FILE" ]; then
      break
    else
      echo "Invalid selection."
    fi
  done
else
  SQL_FILE="$1"
fi

if [ ! -f "$SQL_FILE" ]; then
  echo "File '$SQL_FILE' does not exist."
  exit 1
fi

# Derive the DB name from the filename, dropping .sql or .sql.gz
DB_NAME=$(basename "$SQL_FILE" | sed -E 's/\.sql(\.gz)?$//')

# Prompt for DB connection info if not set
: "${POSTGRES_HOST:=localhost}"
: "${POSTGRES_USER:=postgres}"

read -p "Postgres host [$POSTGRES_HOST]: " input_host
POSTGRES_HOST="${input_host:-$POSTGRES_HOST}"

read -p "Postgres user [$POSTGRES_USER]: " input_user
POSTGRES_USER="${input_user:-$POSTGRES_USER}"

read -s -p "Postgres password: " POSTGRES_PASSWORD
echo

export PGPASSWORD="$POSTGRES_PASSWORD"

echo "Creating database '$DB_NAME' on $POSTGRES_HOST as $POSTGRES_USER..."
psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "DROP DATABASE IF EXISTS \"$DB_NAME\";"
psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "CREATE DATABASE \"$DB_NAME\";"

echo "Restoring $SQL_FILE to $DB_NAME..."
case "$SQL_FILE" in
  *.gz)
    zcat "$SQL_FILE" | psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$DB_NAME"
    ;;
  *)
    psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$DB_NAME" -f "$SQL_FILE"
    ;;
esac

echo "Restore complete."
