#!/bin/sh
# Render container entrypoint: harden the uploads mount, migrate, then start Next.
set -eu

UPLOAD_DIR="${UPLOAD_DIR:-/var/data/uploads}"
PORT="${PORT:-10000}"

mkdir -p "$UPLOAD_DIR/voice" "$UPLOAD_DIR/image"
chown -R nextjs:nodejs "$UPLOAD_DIR"

PROBE="$UPLOAD_DIR/.boot-write-ok"
if ! setpriv --reuid=nextjs --regid=nodejs --init-groups sh -c "printf ok > \"$PROBE\" && rm -f \"$PROBE\""; then
  echo "boot: UPLOAD_DIR not writable by nextjs at $UPLOAD_DIR" >&2
  exit 1
fi
echo "boot: uploads ready at $UPLOAD_DIR"

if [ -n "${DATABASE_URL:-}" ]; then
  echo "boot: running migrations..."
  if ! node scripts/migrate.mjs; then
    echo "boot: migrate failed; starting server so 0.0.0.0:${PORT} still listens" >&2
  fi
else
  echo "boot: DATABASE_URL unset; skipping migrations"
fi

echo "boot: starting server on 0.0.0.0:${PORT}"
exec setpriv --reuid=nextjs --regid=nodejs --init-groups env HOSTNAME=0.0.0.0 node server.js
