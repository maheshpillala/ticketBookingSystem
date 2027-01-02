#!/bin/sh
# Restore into a unique scratch database. Never drop or overwrite ticketdb.
set -eu
: "${1:?Provide a dump path}"
dc(){ docker compose --env-file "${SHOWTIME_ENV:-server/.env}" exec -T postgres "$@"; }
db="restore_check_$(date +%s)_$$"
dc createdb -U user "$db"
trap 'dc dropdb -U user "$db"' EXIT
dc pg_restore --exit-on-error --no-owner -U user -d "$db" < "$1"
dc psql -U user "$db" -v ON_ERROR_STOP=1 -c 'SELECT count(*) AS bookings FROM bookings; SELECT count(*) AS versions FROM schema_versions; SELECT count(*) AS audit_events FROM audit_log;'
