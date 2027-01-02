#!/bin/sh
# Run inside the primary container with two generated, URL-safe credentials.
# The report role only reads aggregate input columns. Streaming is internal.
set -eu
: "${REPLICA_PASSWORD:?}" "${REPORT_PASSWORD:?}"
psql -v ON_ERROR_STOP=1 -U user -d ticketdb <<'SQL'
\getenv stream REPLICA_PASSWORD
\getenv reports REPORT_PASSWORD
SELECT 'CREATE ROLE showtime_stream LOGIN REPLICATION' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='showtime_stream') \gexec
SELECT 'CREATE ROLE showtime_reports LOGIN' WHERE NOT EXISTS(SELECT FROM pg_roles WHERE rolname='showtime_reports') \gexec
ALTER ROLE showtime_stream PASSWORD :'stream';
ALTER ROLE showtime_reports PASSWORD :'reports';
GRANT SELECT (show_id,total_amount,status,booked_at) ON bookings TO showtime_reports;
GRANT SELECT ON movies,venues,screens,shows TO showtime_reports;
SQL
rule='host replication showtime_stream samenet scram-sha-256'
grep -Fxq "$rule" "$PGDATA/pg_hba.conf" || echo "$rule" >> "$PGDATA/pg_hba.conf"
psql -U user -d ticketdb -c 'SELECT pg_reload_conf()'
