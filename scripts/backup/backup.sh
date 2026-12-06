#!/bin/bash

set -e

# Redirect output to a log file when running in cron
LOG_FILE=${BACKUP_DIR:-/backups}/backup.log

# Rotate the log before writing to it so it can't grow without bound.
# The container has no `logrotate`, and the script runs hourly, so we do a
# simple size-based rotation here: when backup.log exceeds LOG_MAX_BYTES,
# shift backup.log.(N-1) -> .N, ..., backup.log -> backup.log.1, and keep
# at most LOG_KEEP compressed generations. Both are overridable via env.
LOG_MAX_BYTES="${BACKUP_LOG_MAX_BYTES:-10485760}"   # 10 MiB
LOG_KEEP="${BACKUP_LOG_KEEP:-5}"
mkdir -p "$(dirname "$LOG_FILE")"
if [ -f "$LOG_FILE" ]; then
  log_size=$(wc -c < "$LOG_FILE" 2>/dev/null || echo 0)
  if [ "$log_size" -ge "$LOG_MAX_BYTES" ]; then
    rm -f "$LOG_FILE.$LOG_KEEP.gz"
    i=$((LOG_KEEP - 1))
    while [ "$i" -ge 1 ]; do
      [ -f "$LOG_FILE.$i.gz" ] && mv "$LOG_FILE.$i.gz" "$LOG_FILE.$((i + 1)).gz"
      i=$((i - 1))
    done
    gzip -c "$LOG_FILE" > "$LOG_FILE.1.gz" && : > "$LOG_FILE"
  fi
fi

exec > >(tee -a "$LOG_FILE") 2>&1

echo "[$(date)] Starting backup script..."

# echo "BACKUP_DATABASES='$BACKUP_DATABASES'"
# echo "POSTGRES_USER='$POSTGRES_USER'"
# echo "POSTGRES_PASSWORD='$POSTGRES_PASSWORD'"
# echo "POSTGRES_HOST='$POSTGRES_HOST'"
# echo "DATABASES: ${DATABASES[@]}"

BACKUP_DIR=${BACKUP_DIR:-/backups}
HOURLY_DIR="$BACKUP_DIR/hourly"
DAILY_DIR="$BACKUP_DIR/daily"
WEEKLY_DIR="$BACKUP_DIR/weekly"
MONTHLY_DIR="$BACKUP_DIR/monthly"
FULL_BACKUP_DIR="$BACKUP_DIR/full"

# Retention windows (number of backups to keep per tier). Each may be
# overridden by the matching BACKUP_RETENTION_* environment variable;
# the value here is the fallback default. These are counts, converted
# below to the age thresholds `find` expects for each tier's cadence:
#   hourly  -> N hours   (backups run hourly)
#   daily   -> N days
#   weekly  -> N weeks    (N * 7 days)
#   monthly -> N months   (N * 31 days, to avoid pruning one early)
RETENTION_HOURLY="${BACKUP_RETENTION_HOURLY:-24}"
RETENTION_DAILY="${BACKUP_RETENTION_DAILY:-7}"
RETENTION_WEEKLY="${BACKUP_RETENTION_WEEKLY:-4}"
RETENTION_MONTHLY="${BACKUP_RETENTION_MONTHLY:-12}"

# Ensure the backup directory is writable
if [ ! -w "$BACKUP_DIR" ]; then
  echo "[$(date)] ERROR: Backup directory $BACKUP_DIR is not writable. Exiting." >&2
  exit 1
fi

# Export PGPASSWORD for passwordless authentication
export PGPASSWORD="${POSTGRES_PASSWORD}"

# Parse databases from environment variable
IFS=',' read -r -a DATABASES <<< "${BACKUP_DATABASES}"

# Parse directories from environment variable
IFS=',' read -r -a BACKUP_DIRS <<< "${BACKUP_DIRECTORIES:-}"

# Validate a freshly written .sql.gz dump and, only if it passes, move it
# atomically into place. Guards against truncated/corrupt dumps being kept
# (and later promoted to daily/weekly/monthly). Checks:
#   1. gzip stream integrity (gzip -t)
#   2. the pg_dump/pg_dumpall completion marker is present, i.e. the dump
#      ran all the way to the end rather than dying part-way.
# Dumps stay plain SQL (gzipped) so they remain restorable with nothing but
# gunzip + psql, independent of any pg_restore/custom-format version.
# Usage: finalize_dump <tmp.part> <final.sql.gz> <completion-marker>
finalize_dump() {
  local tmp="$1" final="$2" marker="$3"
  if ! gzip -t "$tmp" 2>/dev/null; then
    echo "[$(date)] ERROR: $(basename "$final") failed gzip integrity check" >&2
    rm -f "$tmp"
    return 1
  fi
  if ! zcat "$tmp" | tail -n 5 | grep -q "$marker"; then
    echo "[$(date)] ERROR: $(basename "$final") missing completion marker (truncated dump)" >&2
    rm -f "$tmp"
    return 1
  fi
  mv "$tmp" "$final"
  return 0
}

# Create directories if they don't exist
mkdir -p "$HOURLY_DIR" "$DAILY_DIR" "$WEEKLY_DIR" "$MONTHLY_DIR" "$FULL_BACKUP_DIR"

# Perform hourly backups for specific databases
TIMESTAMP=$(date +%Y%m%d%H%M%S)
for DB in "${DATABASES[@]}"; do
  echo "[$(date)] Backing up database: $DB"
  tmp="$HOURLY_DIR/.${DB}_backup_$TIMESTAMP.sql.gz.part"
  final="$HOURLY_DIR/${DB}_backup_$TIMESTAMP.sql.gz"
  # pipefail (local to this dump) so a pg_dump failure isn't hidden by gzip
  # exiting 0. The `if` keeps set -e from aborting the whole run on one DB.
  set -o pipefail
  if pg_dump -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$DB" | gzip -c > "$tmp"; then
    dump_ok=1
  else
    dump_ok=0
  fi
  set +o pipefail
  if [ "$dump_ok" -eq 1 ] && finalize_dump "$tmp" "$final" "PostgreSQL database dump complete"; then
    echo "[$(date)] Successfully backed up and validated database: $DB"
  else
    echo "[$(date)] Error backing up database: $DB" >&2
    rm -f "$tmp"
  fi
done

# Perform hourly backups for directories
# for DIR in "${BACKUP_DIRS[@]}"; do
#   if [ -n "$DIR" ] && [ -d "$DIR" ]; then
#     DIR_NAME=$(basename "$DIR")
#     echo "[$(date)] Backing up directory: $DIR"
#     if tar -czf "$HOURLY_DIR/${DIR_NAME}_backup_$TIMESTAMP.tar.gz" -C "$(dirname "$DIR")" "$(basename "$DIR")" 2>/dev/null; then
#       echo "[$(date)] Successfully backed up directory: $DIR"
#     else
#       echo "[$(date)] Error backing up directory: $DIR" >&2
#     fi
#   elif [ -n "$DIR" ]; then
#     echo "[$(date)] Warning: Directory $DIR does not exist, skipping..." >&2
#   fi
# done

# Retention policy for hourly backups
echo "[$(date)] Applying retention policy for hourly backups..."
find "$HOURLY_DIR" -type f -mmin +$((RETENTION_HOURLY * 60)) -exec rm {} \; # Keep RETENTION_HOURLY hourly backups

# Perform daily full server backup at midnight
if [ "$(date +%H)" == "00" ]; then
  echo "[$(date)] Performing daily full server backup..."
  full_tmp="$FULL_BACKUP_DIR/.full_backup_$TIMESTAMP.sql.gz.part"
  full_final="$FULL_BACKUP_DIR/full_backup_$TIMESTAMP.sql.gz"
  set -o pipefail
  if pg_dumpall -h "$POSTGRES_HOST" -U "$POSTGRES_USER" | gzip -c > "$full_tmp"; then
    full_ok=1
  else
    full_ok=0
  fi
  set +o pipefail
  if [ "$full_ok" -eq 1 ] && finalize_dump "$full_tmp" "$full_final" "PostgreSQL database cluster dump complete"; then
    mv "$full_final" "$DAILY_DIR/"
    echo "[$(date)] Successfully performed daily full server backup."
  else
    echo "[$(date)] Error performing daily full server backup." >&2
    rm -f "$full_tmp"
  fi
  
  # Also backup all directories to daily at midnight
  for DIR in "${BACKUP_DIRS[@]}"; do
    if [ -n "$DIR" ] && [ -d "$DIR" ]; then
      DIR_NAME=$(basename "$DIR")
      echo "[$(date)] Creating daily backup for directory: $DIR"
      if tar -czf "$DAILY_DIR/${DIR_NAME}_backup_$TIMESTAMP.tar.gz" -C "$(dirname "$DIR")" "$(basename "$DIR")" 2>/dev/null; then
        echo "[$(date)] Successfully created daily backup for directory: $DIR"
      else
        echo "[$(date)] Error creating daily backup for directory: $DIR" >&2
      fi
    fi
  done
fi

# Retention policy for daily, weekly, and monthly backups
echo "[$(date)] Applying retention policy for daily, weekly, and monthly backups..."
find "$DAILY_DIR" -type f -mtime +"$RETENTION_DAILY" -exec rm {} \;              # Keep RETENTION_DAILY daily backups
find "$WEEKLY_DIR" -type f -mtime +$((RETENTION_WEEKLY * 7)) -exec rm {} \;      # Keep RETENTION_WEEKLY weekly backups
find "$MONTHLY_DIR" -type f -mtime +$((RETENTION_MONTHLY * 31)) -exec rm {} \;   # Keep RETENTION_MONTHLY monthly backups

# Rotate backups
if [ "$(date +%u)" == "7" ]; then
  echo "[$(date)] Rotating weekly backups..."
  LATEST_DAILY_BACKUP=$(ls -t "$DAILY_DIR" | head -n 1)
  if [ -n "$LATEST_DAILY_BACKUP" ]; then
    cp "$DAILY_DIR/$LATEST_DAILY_BACKUP" "$WEEKLY_DIR/"
    echo "[$(date)] Weekly backup rotated from $LATEST_DAILY_BACKUP"
  else
    echo "[$(date)] No daily backup found to rotate to weekly." >&2
  fi
  
  # Rotate directory backups to weekly
  for DIR in "${BACKUP_DIRS[@]}"; do
    if [ -n "$DIR" ]; then
      DIR_NAME=$(basename "$DIR")
      LATEST_DAILY_DIR_BACKUP=$(ls -t "$DAILY_DIR" | grep "${DIR_NAME}_backup.*\.tar\.gz$" | head -n 1)
      if [ -n "$LATEST_DAILY_DIR_BACKUP" ]; then
        cp "$DAILY_DIR/$LATEST_DAILY_DIR_BACKUP" "$WEEKLY_DIR/"
        echo "[$(date)] Weekly directory backup rotated from $LATEST_DAILY_DIR_BACKUP"
      fi
    fi
  done
fi

if [ "$(date +%d)" == "01" ]; then
  echo "[$(date)] Rotating monthly backups..."
  LATEST_WEEKLY_BACKUP=$(ls -t "$WEEKLY_DIR" | head -n 1)
  if [ -n "$LATEST_WEEKLY_BACKUP" ]; then
    cp "$WEEKLY_DIR/$LATEST_WEEKLY_BACKUP" "$MONTHLY_DIR/"
    echo "[$(date)] Monthly backup rotated from $LATEST_WEEKLY_BACKUP"
  else
    echo "[$(date)] No weekly backup found to rotate to monthly." >&2
  fi
  
  # Rotate directory backups to monthly
  for DIR in "${BACKUP_DIRS[@]}"; do
    if [ -n "$DIR" ]; then
      DIR_NAME=$(basename "$DIR")
      LATEST_WEEKLY_DIR_BACKUP=$(ls -t "$WEEKLY_DIR" | grep "${DIR_NAME}_backup.*\.tar\.gz$" | head -n 1)
      if [ -n "$LATEST_WEEKLY_DIR_BACKUP" ]; then
        cp "$WEEKLY_DIR/$LATEST_WEEKLY_DIR_BACKUP" "$MONTHLY_DIR/"
        echo "[$(date)] Monthly directory backup rotated from $LATEST_WEEKLY_DIR_BACKUP"
      fi
    fi
  done
fi

# Restore daily backup (only at midnight)
if [ "$(date +%H)" == "00" ]; then
  echo "[$(date)] Restoring daily backup..."
  DAILY_BACKUP=$(ls -t "$HOURLY_DIR" | grep "${RESTORE_DATABASE}_backup" | head -n 1)
  if [ -n "$DAILY_BACKUP" ]; then
    psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "DROP DATABASE IF EXISTS $RESTORE_DB_DAILY;"
    psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "CREATE DATABASE $RESTORE_DB_DAILY;"
    zcat "$HOURLY_DIR/$DAILY_BACKUP" | psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$RESTORE_DB_DAILY"
    echo "[$(date)] Daily backup restored from $DAILY_BACKUP"
  else
    echo "[$(date)] No daily backup found to restore." >&2
  fi
fi

# Restore weekly backup (only on Sundays at midnight)
if [ "$(date +%u)" == "7" ] && [ "$(date +%H)" == "00" ]; then
  echo "[$(date)] Restoring weekly backup..."
  WEEKLY_BACKUP=$(ls -t "$HOURLY_DIR" | grep "${RESTORE_DATABASE}_backup" | head -n 1)
  if [ -n "$WEEKLY_BACKUP" ]; then
    psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "DROP DATABASE IF EXISTS $RESTORE_DB_WEEKLY;"
    psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -c "CREATE DATABASE $RESTORE_DB_WEEKLY;"
    zcat "$HOURLY_DIR/$WEEKLY_BACKUP" | psql -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$RESTORE_DB_WEEKLY"
    echo "[$(date)] Weekly backup restored from $WEEKLY_BACKUP"
  else
    echo "[$(date)] No weekly backup found to restore." >&2
  fi
fi

echo "[$(date)] Backup script completed."
