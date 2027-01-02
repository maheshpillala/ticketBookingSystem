#!/bin/sh
# Fault injection requires an explicitly disposable stack. The script will
# not operate on the default Compose project or on a remote Docker daemon.
set -eu
test "${SHOWTIME_DISPOSABLE:-}" = yes
case "$COMPOSE_PROJECT_NAME" in showtimecheck*) ;; *) exit 2;; esac
case "${DOCKER_HOST:-unix://}" in unix://*) ;; *) exit 2;; esac
dc(){ docker compose --env-file "$SHOWTIME_ENV" "$@"; }
base=http://127.0.0.1:18091
resume(){ dc start express-app-2 worker redis >/dev/null; }
trap resume EXIT
dc stop express-app-2 worker
curl --max-time 5 --retry 3 --retry-all-errors -fsS "$base/health/ready" >/dev/null
# An unprocessed notification must survive a worker restart.
dc exec -T postgres psql -U user ticketdb -v ON_ERROR_STOP=1 <<'SQL'
WITH fixture AS (
 INSERT INTO bookings(user_id,show_id,status,expires_at)
 SELECT (SELECT id FROM users LIMIT 1),id,'cancelled',now() FROM shows LIMIT 1 RETURNING id)
INSERT INTO outbox_events(booking_id,kind,reason) SELECT id,'send-cancellation','restart-check' FROM fixture;
SQL
dc start express-app-2 worker
sleep 8
test "$(dc exec -T postgres psql -U user ticketdb -Atc "SELECT count(*) FROM outbox_events WHERE reason='restart-check' AND delivered_at IS NULL")" = 0
dc stop redis
test "$(curl -sS -m 8 -o /dev/null -w '%{http_code}' "$base/health/ready")" = 503
test "$(curl -sS -m 8 -o /dev/null -w '%{http_code}' "$base/api/v1/movies")" = 503
dc start redis
curl --retry 8 --retry-delay 2 --retry-all-errors -fsS "$base/health/ready"
trap - EXIT
echo 'Replica loss, queue recovery and Redis outage checks passed.'
