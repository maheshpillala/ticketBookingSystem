#!/bin/sh
# Stream a consistent custom-format dump to a private file outside Git.
set -eu
umask 077
: "${1:?Give a new backup filename outside the repository}"
test ! -e "$1"
docker compose --env-file "${SHOWTIME_ENV:-server/.env}" exec -T postgres pg_dump -U user -Fc ticketdb > "$1"
docker compose --env-file "${SHOWTIME_ENV:-server/.env}" exec -T postgres pg_restore --list < "$1" >/dev/null
