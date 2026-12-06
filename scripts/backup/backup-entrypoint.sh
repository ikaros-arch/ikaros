#!/bin/bash
# filepath: scripts/backup/backup-entrypoint.sh

# Export all env vars to /etc/environment for cron jobs
printenv | grep -v "no_proxy" > /etc/environment

# Start cron in foreground
exec cron -f