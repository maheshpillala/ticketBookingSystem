# Showtime operations and test guide

[Back to architecture](../README.md) · [Compose](../docker-compose.yml) · [CI](../.github/workflows/showtime.yml)

All commands below start at the repository root. Use a local Docker engine. The test commands write fixtures, simulate payments, and in the explicitly marked outage test stop isolated containers. Do not target customer data.

## Environment

Run `node ops/create-env.mjs` once for a new Compose project. The generator uses random, URL-safe values and exclusive file creation. Keep credentials and database backups outside version control. Existing environments can copy the missing **names** from [server/.env.example](../server/.env.example) and fill them with fresh values. The example also documents variables for a standalone Express process. Compose builds its own connection URLs.

| Setting | Purpose |
|---|---|
| `DB_PASSWORD` | Primary database initialization. Preserve the original value when reusing a volume. |
| `JWT_SECRET` and `JWT_REFRESH_SECRET` | Independent access and refresh signing keys. Changing them invalidates existing tokens. |
| `AUTO_SEED` | Set to `true` only for the fictional catalogue. Hourly refresh extends showtimes without resetting bookings. |
| `SANDBOX_WEBHOOK_SECRET` | Optional HMAC key. The simulator endpoint is disabled when empty. |
| `GRAFANA_PASSWORD` | Required by the monitoring overlay. |
| `REPLICA_PASSWORD` and `REPORT_PASSWORD` | Separate streaming and reporting roles for the standby. Use random hexadecimal strings. |
| `SHOWTIME_HTTP`, `SHOWTIME_PG_PORT`, `SHOWTIME_REDIS_PORT` | Host bindings, defaulting to 80, 5432 and 6379. Use `127.0.0.1:8080` for a private HTTP listener on another port. |
| `CORS_ORIGIN` | Allowed browser origin for Express and Socket.IO. The standard setup serves both from NGINX. |

The Docker stack is a development environment. Do not expose database, metrics or admin ports to the internet. A public rollout needs TLS, narrowly scoped database credentials, managed secrets, protected monitoring, retention rules, off-host backups and an operational owner.

## Repeatable tests

### Isolated tests and builds

```sh
npm ci
npm ci --prefix server
npm run build
npm run lint
npm test
npm audit --prefix server --omit=dev
```

[booking.test.js](../tests/booking.test.js) covers calendar rollover, expiration, duplicate seats, a competing booking, ownership, retries and cancellation. [reliability.test.js](../tests/reliability.test.js) covers operation deadlines, retry classification, the public API version, cursor continuity when a new row arrives and payment key conflicts. The default tests use the memory adapter.

### Full-stack test project

Use a fresh terminal. The generated file selects loopback-only ports 18091, 15495 and 16391. If it already exists from a previous test, reuse the file instead of regenerating it. The project name isolates volumes from a regular developer stack.

```sh
node ops/create-env.mjs --test
export SHOWTIME_ENV=.env.test.local
export COMPOSE_PROJECT_NAME=showtimecheck27
dc() { docker compose --env-file "$SHOWTIME_ENV" "$@"; }
dc up -d --build --wait
dc exec -T express-app-1 npm run seed
dc exec -T express-app-1 npm run migrate
curl -fsS http://127.0.0.1:18091/health/ready
BOOKING_TEST_URL=http://127.0.0.1:18091 npm test
```

Allow about 40 seconds for the intentionally low NGINX authentication quota to refill between the preceding suite and the next one. The clock-manipulation test is skipped when testing a network endpoint.

```sh
node --env-file=.env.test.local tests/docker.mjs
dc exec -T -e SHOWTIME_DISPOSABLE=yes express-app-1 node --input-type=module < tests/contention.mjs
dc exec -T -e SHOWTIME_DISPOSABLE=yes express-app-1 node --input-type=module < tests/recovery.mjs
dc exec -T postgres psql -U user ticketdb < ops/plans.sql
```

| Test | Evidence |
|---|---|
| [Docker integration](../tests/docker.mjs) | Refresh-token reuse and non-admin access fail. A joined Socket.IO room receives a lock event. Pagination, successful replay, key mismatch, signed webhook delivery and cancellation are asserted. |
| [Contention](../tests/contention.mjs) | Creates 100 synthetic users inside the isolated database and calls all three internal Express services. Checks one hold, 99 conflicts, a single successful payment despite retries, and cancellation. This bypasses NGINX to test the reservation logic directly. |
| [Recovery](../tests/recovery.mjs) | Inserts an abandoned capture and a dead letter. Checks eventual refund, one inbox record after admin replay and rejection of an audit update. |
| [Query plans](../ops/plans.sql) | Compare execution time, rows scanned, buffers and index choice. Run with representative data before drawing conclusions. |

### Load and failure exercises

```sh
docker run --rm -i --network showtimecheck27_ticket-net grafana/k6:latest run - < tests/catalogue.k6.js
SHOWTIME_DISPOSABLE=yes sh tests/outage.sh
```

The [k6 script](../tests/catalogue.k6.js) sends 60 paced reads with five virtual users and checks the payload and p95 latency. The test is a local regression check, not a production capacity estimate. The [outage script](../tests/outage.sh) stops one API instance and the worker, checks gateway availability, stages an undelivered event, restarts the processes and confirms delivery. It then interrupts Redis. Readiness and rate-limited operations should return 503 until recovery. A browser should reload the seat map after recovery.

Use `dc logs --tail 60 worker express-app-1` and `dc ps` for diagnosis. Stop only this test project with `dc down`. If overlays are enabled, include the same `-f` arguments on shutdown. Named volumes persist.

## Monitoring

From a standard project with the generated `server/.env` run

```sh
docker compose --env-file server/.env -f docker-compose.yml -f compose.monitor.yml up -d --build --wait
```

The [monitoring overlay](../compose.monitor.yml) supplies the collector and log destinations to the API and worker. It creates local-only, short-lived monitoring services. Prometheus reads internal metrics directly from all three Express instances on port 5000 and the worker on 9100. NGINX does not proxy the metrics endpoint.

| Tool | What to inspect |
|---|---|
| [Grafana](http://localhost:13000/d/showtime) | Sign in as `admin` using the local `GRAFANA_PASSWORD`. The dashboard shows p95 latency, booking events, current sockets, pool usage, queued work, HTTP status and scrape health. |
| [Prometheus](http://localhost:19090/targets) | Expect four healthy targets. Inspect `showtime_events_total` and `showtime_http_seconds_bucket`. |
| [Jaeger](http://localhost:16686) | Find `showtime-api` or `showtime-worker`. Copy an `X-Trace-Id` from a confirmation response. Inspect the transaction, provider and notification spans. |
| Grafana Explore | Select Loki and query `{app="showtime"}`. Search for the same trace ID. Only structured application logs are forwarded. |
| [Alertmanager](http://localhost:19093) | [Rules](../ops/monitor/rules.yml) detect scrape failures, elevated HTTP failures and notification dead letters. The receiver stays local. |

HTTP route templates bound the number of metric labels. Request bodies, payment keys and credentials do not belong in logs. The in-memory log buffer may drop records during an outage. Audit history and the SQL inbox serve separate durability needs.

## Optional reporting standby

Start the base stack first. Run the following from a fresh shell with a standard generated `server/.env`. The Node wrapper reads the generated environment without printing secrets or sourcing arbitrary shell code.

```sh
node --env-file=server/.env --input-type=module -e "
 import {execFileSync} from 'node:child_process';
 execFileSync('docker',['compose','--env-file','server/.env','exec','-T','-e','REPLICA_PASSWORD','-e','REPORT_PASSWORD','postgres','sh','-s'],{stdio:'inherit'});
" < ops/prepare-replica.sh
docker compose --env-file server/.env -f docker-compose.yml -f compose.replica.yml up -d --wait
docker compose --env-file server/.env -f docker-compose.yml -f compose.replica.yml exec -T replica psql -U user ticketdb -c 'SELECT pg_is_in_recovery()'
docker compose --env-file server/.env exec -T postgres psql -U user ticketdb -c 'SELECT state,sync_state FROM pg_stat_replication'
```

The helper adds a replication-only login and a separate limited reporting role. The standby takes a physical base backup and streams WAL. Look for `true`, `streaming` and `async`. Only the report worker uses the replica. Primary fallback preserves reporting if it is unreachable. Replication lag can delay a report. There is no automatic promotion. Use both overlay filenames on the same Compose command to keep monitoring and the standby enabled together.

## Migrations, backups and recovery

The runner applies the original schema and the previously separate partial indexes, then numbered SQL files in lexicographic order. A checksum mismatch stops startup. Append a new version for every change. For a breaking change, expand the schema first, backfill, move clients, then remove old fields in a later deployment. Test migrations and rollback on a restored copy first.

```sh
sh ops/backup.sh "$HOME/showtime-backup.dump"
sh ops/restore-check.sh "$HOME/showtime-backup.dump"
```

The first script writes a private PostgreSQL custom-format dump and refuses an existing filename. The second creates a separate database, restores the dump, reads booking, migration and audit counts, then drops only that scratch database. Compare counts with the source. Copy encrypted backups off-host for a real recovery plan. Replication also copies accidental writes and cannot replace backups. Redis is outside the dump. SQL holds the authoritative booking data, replay records and outstanding notification intents.

## Sandbox and queue operations

- `POST /api/v1/webhooks/sandbox` accepts raw JSON with `type` equal to `capture.completed`, a unique UUID `id` and `booking_id`. Send `X-Sandbox-Time` in Unix seconds and `X-Sandbox-Signature` as hexadecimal HMAC-SHA256 of the timestamp, a period and the exact body bytes. The five-minute timestamp window and unique receipt ID bound replay. See [the executable client](../tests/docker.mjs). This is a local protocol, incompatible with a real bank or payment gateway.
- `GET /api/v1/admin/jobs/stats` reports BullMQ counts. `GET /api/v1/admin/jobs/failed` lists failed jobs. `GET /api/v1/admin/jobs/dead` shows unresolved notification events. Investigate the cause before `POST /api/v1/admin/jobs/dead/{id}/replay`. A 202 response means the relay can try again.
- `GET /api/v1/cache/stats` and `GET /api/v1/circuit-breaker/stats` require an administrator. The standalone `POST /api/v1/payments` circuit-breaker exercise does not issue a reservation. Use `/bookings/confirm` for checkout.
- A failed API instance may leave an in-flight response uncertain. Reuse the original payment key, then check history. The application does not automatically retry arbitrary writes.

## Release and rollback

The [GitHub Actions workflow](../.github/workflows/showtime.yml) runs on pull requests and pushes to main. Its optional production job requires a manual run on main with `publish` selected, a GitHub `production` environment and `NETLIFY_AUTH_TOKEN` and `NETLIFY_SITE_ID` secrets. No token belongs in the repository. Configure review rules in GitHub if required.

Build from a clean checkout, smoke-test the Netlify preview and confirm the linked site before publishing. Smoke-test `/api/v1/movies`, `/api/cities` and a complete guest checkout and cancellation. A site-scoped Blobs store can be shared by previews and production. Use synthetic accounts. For rollback, republish the previous successful Netlify deploy, then check both API versions. Code rollback does not rewind stored reservations. For Docker, redeploy a compatible image and use a forward migration or a verified restore plan for data changes.
