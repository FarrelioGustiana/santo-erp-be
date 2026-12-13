#!/bin/sh
# Daily database dump into ./backups on the VPS (custom format, restore with pg_restore).
# First dump a minute after start, then every 24 hours; dumps older than KEEP_DAYS are removed.
# Copy the folder off the server now and then: a backup on the same disk does not survive the disk.
set -eu
umask 077   # dumps hold password hashes: owner-only

sleep 60
while true; do
  name="/backups/santo_erp-$(date +%Y%m%d-%H%M).dump"
  if pg_dump --format=custom --file="$name.partial"; then
    mv "$name.partial" "$name"
    echo "backup written: $name ($(du -h "$name" | cut -f1))"
    # Old dumps go only after a good new one, so failing backups never empty the folder.
    find /backups -name 'santo_erp-*.dump' -mtime "+${KEEP_DAYS:-14}" -delete
  else
    rm -f "$name.partial"
    echo "backup FAILED at $(date)" >&2
  fi
  sleep 86400
done
