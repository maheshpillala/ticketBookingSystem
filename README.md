# Showtime · Online ticket booking

[Open the live demo](https://showtime-mahesh.netlify.app/) · [Browse the live movie API](https://showtime-mahesh.netlify.app/api/v1/movies) · [Operations and test guide](docs/operations.md)

Showtime is a React cinema application and an executable study of concurrent reservations. Pick a film, city and showtime, select up to ten seats, review a five-minute hold and confirm or cancel a ticket. The backend calculates the price in rupees. The UI displays showtimes in Indian Standard Time.

**Use synthetic details and a unique test password.** The films are fictional. Payments, refunds and notification delivery are simulated. There is no real ticket, bank transfer, email or SMS.

## Try a booking in two minutes

1. Choose **Book tickets**, a show and two seats. Select **Continue** to create a hold. Selecting a seat in the browser alone does not reserve it.
2. Visit the same show in a private browser window. The held seats become unavailable. A second attempt to acquire them returns HTTP 409 even if the map has not refreshed yet.
3. Confirm the demo payment, open **My tickets**, cancel and watch the seats return. A signed-in account can revisit history. Signing out of a generated guest account discards the browser's access to that account.
4. Try closing checkout and resuming from **My tickets**. The server checks the deadline even if the browser timer stopped.

## Two ways to run the project

The same [React client](client/src/main.jsx) talks to two independent implementations of the customer API. [Shared cinema rules](server/src/domain/cinema.js) validate seat selections, compute the rolling demo schedule and decide legal booking transitions. Each deployment owns its own data.

| Feature | [Public Netlify demo](netlify/functions/api.mjs) | [Docker Compose](docker-compose.yml) |
|---|---|---|
| API | Node.js function and [demo handler](server/demo/api.js) | NGINX and three Express instances |
| Storage | Netlify Blobs with strong reads | PostgreSQL 16 plus Redis 7 |
| Authentication | scrypt, random 12-hour sessions | bcrypt, signed JWTs, single-use refresh token rotation, user and admin roles |
| Concurrency | Conditional writes on a versioned reservations document | Redis leases, optimistic seat updates, row locks and database transactions |
| Updates | Poll every eight seconds on the seat picker | Socket.IO and Redis adapter, 20-second refresh fallback |
| Expiration | Recompute on ledger reads and writes | Enforce at confirmation and run a minute-by-minute BullMQ sweep |
| History | Continue after a booking ID in a bounded array | Indexed keyset pagination with a timestamp and UUID |
| Operations | Function responses include trace IDs | Admin routes, outbox, replay, audit, metrics, tracing and optional standby |

**The public URL runs the Netlify column.** Publishing the frontend and function does not provision a Docker host. The Blobs implementation keeps each group of seats and its booking in one conditional write. It retries a competing write up to eight times. This limits throughput because unrelated shows share a document. Reservations older than seven days after showtime drop out on the next write. Account and session records remain stored until removed, even after session access expires.

## Run locally

Use Node.js 24, npm, Docker Desktop or Docker Engine with Compose v2 or newer. Start commands from the repository root.

### Full stack

```sh
npm ci
npm run build
node ops/create-env.mjs
docker compose --env-file server/.env up -d --build --wait
docker compose --env-file server/.env exec -T express-app-1 npm run seed
curl -fsS http://localhost/health/ready
```

[Open Showtime](http://localhost/) · [Swagger UI](http://localhost/api-docs/) · [OpenAPI JSON](http://localhost/openapi.json)

The generator creates a private `server/.env` with random secrets and enables rolling demo seeding. It refuses to overwrite existing settings. **For an existing installation**, keep the existing database password and JWT keys. Skip the generator and review [environment options](docs/operations.md#environment). Back up existing data before applying new migrations. A PostgreSQL data volume retains the password used at initialization.

The seed takes a transaction lock and inserts missing rows for today and the next three days. It preserves reservations. With `AUTO_SEED=true` the worker replenishes the calendar hourly. No default administrator is created.

Rebuild the Vite client after UI edits. Use `docker compose --env-file server/.env down` to stop while preserving volumes. PostgreSQL and Redis bind to loopback. NGINX defaults to port 80. See the [operations guide](docs/operations.md) for isolated ports, a reporting standby and dashboards.

### Lightweight development server

```sh
npm ci
npm ci --prefix client
npm run dev
```

In a second terminal run `npm run dev --prefix client` and visit the Vite URL. The local demo uses a [memory store](server/demo/memory.js) with conditional writes. Restarting it clears the data. Sign out and start a new session after a restart.

## How a reservation travels through the system

```mermaid
flowchart LR
  Browser[React browser] -->|HTTP and WebSocket| Edge[NGINX]
  Edge --> API[Express x 3]
  API --> DB[(PostgreSQL primary)]
  API --> Redis[(Redis)]
  DB -->|outbox rows| Relay[Worker relay]
  Relay --> Queue[BullMQ on Redis]
  Queue --> Worker[Notification, expiry and report jobs]
  Worker --> DB
  DB -. streaming .-> Standby[(Optional standby)]
  Worker -. reports .-> Standby
  API -. telemetry .-> Monitor[Prometheus, Jaeger and Loki]
  Worker -. telemetry .-> Monitor
  Monitor --> Grafana
```

### 1. React and HTTP

[main.jsx](client/src/main.jsx) uses React hooks for search, filters, modal state, seat selection, countdown and booking history. Effects subscribe to a show room and clean up sockets and timers when the selection changes. City and watchlist preferences belong to the browser. [api.js](client/src/api.js) sends same-origin requests, attaches the current bearer token, bounds request time and clears expired sessions. The browser currently asks the user to sign in again after access expiry. The Docker refresh endpoint is available for other clients.

[NGINX](nginx/nginx.conf) uses least connections for HTTP and sticky routing for WebSockets. [Express](server/src/app.js) validates requests, checks identity and delegates to services. Controllers translate between HTTP and domain results. The Redis Socket.IO adapter shares updates between instances. Seat events trigger a fresh map request, which keeps the database authoritative.

### 2. Holding seats

[bookingService.js](server/src/services/bookingService.js) sorts the seat rows, acquires a Redis `SET NX EX` lease per seat using the reservation UUID, then updates each PostgreSQL row only if its version and available status match. The update increments the version. A mismatch aborts the entire transaction, including earlier seats in the same group. A Lua compare-and-delete releases only the caller's leases. A delayed cleanup cannot remove another reservation's lock.

The five-minute deadline is capped at showtime. Redis expiration alone cannot change PostgreSQL rows. An expired hold can stay visible until the cleanup job runs. The server rejects late payment independently of the worker.

### 3. Confirming, cancelling and recovering

```mermaid
stateDiagram-v2
  [*] --> pending : hold seats
  pending --> confirmed : capture and commit
  pending --> cancelled : release
  pending --> failed : deadline passed
  confirmed --> cancelled : cancel before show
```

- **Idempotency.** [Middleware](server/src/middleware/idempotency.js) acquires a short Redis lease and fingerprints the request. A changed payload with the same key returns 409. Concurrent work gets a retry hint. Successful responses are replayable for 24 hours through Redis and PostgreSQL. A unique payment key and a locked booking row protect the durable operation if response caching fails. Use the same key for retries of a single payment.
- **Transactions.** Confirmation, cancellation and cleanup serialize through `FOR UPDATE OF b`. The service compares the number of changed seats with the reservation size before committing. PostgreSQL commits the payment record, booking state, seats and notification intent together.
- **Saga and compensation.** The [local provider simulator](server/src/services/gateway.js) records capture separately so failure between capture and confirmation is observable. Timed-out calls use bounded [retries with jitter](server/src/utils/retry.js) and a [circuit breaker](server/src/services/circuitBreaker.js). A cancelled or expired capture moves through refund pending to refunded. Reconciliation skips bookings currently locked by confirmation. A signed webhook can request reconciliation and the worker also sweeps periodically. A webhook cannot create a payment.
- **Outbox and inbox.** The [relay](server/src/services/outbox.js) claims due rows with `FOR UPDATE SKIP LOCKED` and a lease. A crash leaves a retryable row. The event UUID doubles as the BullMQ job ID. The [worker](server/src/jobs/bookingWorker.js) records the simulated notification in a unique SQL inbox. This supports repeated delivery attempts with one durable inbox record. Real email delivery would require provider-side duplicate protection.
- **Dead letters.** After retries are exhausted, the SQL outbox records a failure reason. An administrator can inspect and replay it. See the [recovery test](tests/recovery.mjs).

## Backend concepts and where to read the code

| Concept | Implementation and design decision |
|---|---|
| SQL schema and migrations | [Schema](server/src/config/schema.sql), [indexes](server/src/config/migration_section5.sql), [versioned changes](server/src/config/migrations) and [runner](server/src/config/migrate.js). A session advisory lock serializes boot. SQL and checksum commit together. |
| Connection pooling | [db.js](server/src/config/db.js) caps each primary pool at 15 and bounds acquisition, statement, lock and idle transaction time. Each transaction keeps the same checked-out client. |
| B-tree indexes | Movie and time, show and status, partial pending and locked indexes, and a covering booking history index. Inspect actual plans with [plans.sql](ops/plans.sql). An index can be slower than a scan on a tiny table. |
| Pagination and N+1 | [getUserBookings](server/src/services/bookingService.js) orders by `(booked_at, id)`, preserves timestamp microseconds and reads one extra row. A lateral seat aggregate replaces one query per booking. One SQL round trip per page. Movie browsing keeps page numbers. |
| Caching | [cache.js](server/src/utils/cache.js) uses cache-aside, jittered TTLs, write invalidation, local in-flight deduplication and Redis refresh leases. Only movie metadata may be served stale during refresh. Seat selection is revalidated on every write. |
| Rate limits | [rateLimiter.js](server/src/middleware/rateLimiter.js) uses Redis time and atomic Lua. Sliding IP windows protect global and auth traffic. A token bucket bounds per-user booking bursts. Headers report remaining capacity and retry delay. NGINX has separate limits. |
| Authentication | [authService.js](server/src/services/authService.js) hashes passwords, signs tokens and claims each refresh ID once in SQL. [auth.js](server/src/middleware/auth.js) verifies the JWT and reloads the user so role changes take effect. |
| Audit and partitioning | [Migration 003](server/src/config/migrations/003_reliability.sql) captures booking, payment and movie mutations via SQL triggers. Four hash partitions keep events for one entity together. Update and delete triggers protect ordinary history writes. Database owners retain administrative power. |
| Observability | [observability.js](server/src/config/observability.js) emits structured Pino request logs, Prometheus measurements and OpenTelemetry spans. The outbox carries trace context across the asynchronous boundary. |
| Operations | [Worker](server/src/jobs/worker.js) drains queues on shutdown. [Docker Compose](docker-compose.yml) gates API startup on dependencies. [CI](.github/workflows/showtime.yml) checks lint, tests, builds, production dependency audit and Docker integration. |

## API quick reference

Use `/api/v1` for new clients. Existing `/api` URLs remain compatible. Send `Authorization: Bearer <access-token>` for private routes. The [OpenAPI definition](server/src/config/openapi.js) covers the main Docker flows. Use each server's own tokens and show IDs.

| Method and path | What to expect |
|---|---|
| `POST /auth/register`, `POST /auth/login` | Test identity and token |
| `GET /movies`, `GET /cities` | Catalogue and locations |
| `GET /movies/{id}/shows`, `GET /shows/{id}/seats` | Showtimes and seat map. Select the returned `show_seat_id`. |
| `POST /bookings/lock-seats` | Send `show_id` and `show_seat_ids`. Returns 201 with a hold or 409 for contention. |
| `POST /bookings/confirm` | Send `booking_id`, `payment_method` set to `demo` and a unique `idempotency_key`. |
| `GET /bookings/my-bookings?limit=10` | Pass the returned `pagination.nextCursor` as `cursor` to load older rows. |
| `POST /bookings/cancel/{id}` | Release a hold or cancel a confirmed ticket before showtime. |

Docker also offers profile and token refresh, booking details, administrative catalogue writes, queue inspection, cache and breaker statistics, and a sandbox webhook. Operational routes and examples are in the [runbook](docs/operations.md).

## Verification and deployment

Run `npm test` for isolated booking logic and demo API tests, then `npm run lint`. Follow [the test guide](docs/operations.md#repeatable-tests) for the 100-customer race, SQL recovery checks, WebSocket test, k6, service outages, backup restore and monitoring profile. Those checks require Docker.

The [Netlify configuration](netlify.toml) builds `client/dist` and packages `netlify/functions`. After a local build, run `netlify deploy --no-build` for a preview of the linked project. Verify the preview, then run `netlify deploy --no-build --prod`. The optional GitHub deployment job requires separately configured credentials. See [release and rollback](docs/operations.md#release-and-rollback).

This is a teaching and portfolio system. Real payment processing, external notifications, automatic database failover, long-term telemetry storage and a public Docker host are outside the demo. The [original roadmap](docs/original-roadmap.md) and [early design exercises](docs/hld/README.md) are historical. Use the executable tests and linked code above to check current behavior.
