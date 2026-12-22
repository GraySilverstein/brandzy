#!/usr/bin/env bash
# Brandzy SQLite backup — WAL-safe, verified, with retention.
#
# Uses `sqlite3 .backup`, which produces a consistent snapshot even while the
# server holds WAL frames (never copy the raw .db/.db-wal files by hand).
# Each backup is verified with `PRAGMA integrity_check` before it counts.
#
# Usage:
#   DATABASE_PATH=./data/talos.db BACKUP_DIR=./backups RETENTION_DAYS=30 ./scripts/backup-sqlite.sh
#
# Restore (DESTRUCTIVE — only to a disposable copy, never over live data):
#   sqlite3 /tmp/restore-check.db "PRAGMA integrity_check;"
#   # then stop the server and copy the verified backup over DATABASE_PATH.
set -euo pipefail

DB="${DATABASE_PATH:-./data/talos.db}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

if [ ! -f "$DB" ]; then
  echo "backup: database not found at $DB" >&2
  exit 1
fi
if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "backup: sqlite3 CLI is required (used for WAL-safe .backup)" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/talos-$STAMP.db"

sqlite3 "$DB" ".backup main '$OUT'"
CHECK="$(sqlite3 "$OUT" "PRAGMA integrity_check;" | head -1)"
if [ "$CHECK" != "ok" ]; then
  echo "backup: integrity_check FAILED on $OUT ($CHECK)" >&2
  rm -f "$OUT"
  exit 1
fi

# Retention: keep the newest $RETENTION_DAYS days of backups.
find "$BACKUP_DIR" -maxdepth 1 -name 'talos-*.db' -mtime +"$RETENTION_DAYS" -delete 2>/dev/null || true

echo "backup: verified $OUT (integrity ok)"
