# 📌 Section 7 — Nginx + Security + Fault Tolerance: Deep Explanation

## What Was Built (Files Created / Modified)

| File | Action | What It Does |
|------|--------|-------------|
| [`nginx/nginx.conf`](../nginx/nginx.conf) | ✅ Replaced | Full production Nginx config |
| [`nginx/Dockerfile`](../nginx/Dockerfile) | ✅ Created | Nginx container image |
| [`docker-compose.yml`](../docker-compose.yml) | ✅ Replaced | Full stack: Nginx + 3×Express + Worker + PG + Redis |
| [`server/ecosystem.config.js`](../server/ecosystem.config.js) | ✅ Created | PM2 cluster mode (local dev alternative) |
| [`server/src/middleware/rateLimiter.js`](../server/src/middleware/rateLimiter.js) | ✅ Replaced | Two-layer rate limiting (3 limiters) |
| [`server/src/middleware/sanitize.js`](../server/src/middleware/sanitize.js) | ✅ Created | XSS + NoSQL injection sanitization |
| [`server/src/middleware/idempotency.js`](../server/src/middleware/idempotency.js) | ✅ Created | Idempotency key caching (prevents double-charge) |
| [`server/src/services/circuitBreaker.js`](../server/src/services/circuitBreaker.js) | ✅ Created | Circuit breaker with opossum |
| [`server/src/jobs/worker.js`](../server/src/jobs/worker.js) | ✅ Created | Standalone Docker/PM2 worker entry-point |
| [`server/Dockerfile`](../server/Dockerfile) | ✅ Created | Express server container image |
| [`server/src/app.js`](../server/src/app.js) | ✅ Modified | Wired all Section 7 middleware + routes |

---

## 7.1 — Nginx as API Gateway + Load Balancer

### What is an API Gateway?
An **API Gateway** is a single entry point that all client requests pass through. Instead of clients calling `express-app-1:5001`, `express-app-2:5002`, etc. directly, they talk to Nginx on port 80 and Nginx decides where to send the request.

```
Internet → Nginx (port 80) → express-app-1:5000
                           → express-app-2:5000
                           → express-app-3:5000
```

### Why is this better than clients talking to Express directly?
- **Security**: Express servers are not exposed to the internet (no public port). Only Nginx is.
- **SSL Termination**: Nginx handles HTTPS. Express only does plain HTTP internally (no cert management in app code).
- **Routing**: Nginx routes `/api/*` to Express, `/` to the React build, `/socket.io/*` to WebSocket backends.
- **Rate limiting at the gateway**: Nginx blocks abuse before it even reaches Node.js (cheap CPU cost).
- **Gzip compression**: Nginx compresses all responses before sending to clients (saves ~70% bandwidth).

### Load Balancing Algorithm Choice

```nginx
upstream express_servers {
    least_conn;   # ← Key decision
    server express-app-1:5000 max_fails=3 fail_timeout=30s;
    server express-app-2:5000 max_fails=3 fail_timeout=30s;
    server express-app-3:5000 max_fails=3 fail_timeout=30s;
}
```

We use **`least_conn`** (least connections) instead of default round-robin because:

| Algorithm | How it works | When to use |
|-----------|-------------|------------|
| `round_robin` (default) | Alternate 1→2→3→1→2→3 | All requests take ~same time |
| `least_conn` | Send to server with fewest active connections | **Variable request duration** (our case: simple GET in 5ms, DB-heavy booking in 500ms) |
| `ip_hash` | Same client → same server always | **WebSockets** (stateful connections) |

For our API: a `/api/movies` call is 5ms, but `/api/bookings/lock-seats` is 200ms. With round-robin, the slow server would keep receiving new connections. With least_conn, idle servers absorb new traffic.

### Why ip_hash for WebSockets?

```nginx
upstream websocket_servers {
    ip_hash;   # ← Critical for Socket.IO
    ...
}
```

Socket.IO maintains a persistent connection per client. When a client reconnects, it must land on the **same Express process** that holds its room membership (`show:42`). If it hits a different process, it's not subscribed to any room.

`ip_hash` hashes the client IP to a consistent backend. Same IP → same server. This is "sticky sessions."

> **Note**: This doesn't scale perfectly if you have users behind NAT (many users share one IP). Section 11 will replace this with the Socket.IO Redis Adapter, which shares room state across all instances.

### The `max_fails=3 fail_timeout=30s` config

```nginx
server express-app-1:5000 max_fails=3 fail_timeout=30s;
```

This is Nginx's **passive health check**:
- If `express-app-1` fails 3 consecutive requests → mark it **down** for 30 seconds
- During those 30s, all traffic goes to `app-2` and `app-3`
- After 30s, Nginx tries `app-1` again

---

## 7.2 — Rate Limiting: Two Layers

### Layer 1: Nginx (network-level)

```nginx
limit_req_zone $binary_remote_addr zone=general:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=auth:10m    rate=5r/m;
limit_req_zone $binary_remote_addr zone=booking:10m rate=10r/m;
```

- Enforced at the **gateway** before the request hits Node.js
- Blocked requests never consume a JavaScript event loop tick
- `$binary_remote_addr` = client IP in binary form (4 bytes for IPv4 vs 15 bytes for string) → more IPs per 10MB zone

### Layer 2: Express (application-level)

```javascript
// globalLimiter  = 100 req / 15 min  (all routes)
// authLimiter    = 10  req / 15 min  (/api/auth/*)
// bookingLimiter = 5   req / 1 min   (/api/bookings/*)
```

Why Express-level rate limiting if Nginx already does it?
1. **Defense in depth** — if Nginx is bypassed (direct access in dev), Express still blocks
2. **Per-user limits** — Express can use `userId` as key for authenticated routes (Nginx only knows IP)
3. **Standardized headers** — Express returns `RateLimit-*` headers (RFC 6585) that tell clients when to retry

### Why different limits per route?

| Route | Nginx | Express | Reasoning |
|-------|-------|---------|-----------|
| General API | 30r/s, burst 20 | 100/15min | Browsing movies fires many requests (pagination, filters) |
| `/api/auth/` | 5r/m, burst 3 | 10/15min | Brute-force target: login/register |
| `/api/bookings/` | 10r/m, burst 5 | 5/1min | Heavy operation: Redis + DB + Socket write per call |

---

## 7.3 — Docker Compose: Full Stack

### YAML Anchors (DRY pattern)

```yaml
x-express-env: &express_env  # Define anchor
  NODE_ENV: production
  DATABASE_URL: ...

express-app-1:
  environment:
    <<: *express_env          # Merge anchor
    INSTANCE_ID: server-1     # Instance-specific override
```

Without anchors, you'd copy-paste the same 8 env vars into 3 service definitions. Change the DB URL → update 3 places. With anchors → update 1 place.

### Service dependency chain

```
postgres (healthy) ──┐
redis    (healthy) ──┼──► express-app-1 (healthy) ──┐
                      ├──► express-app-2 (healthy) ──┼──► nginx
                      └──► express-app-3 (healthy) ──┘
                      └──► worker
```

`condition: service_healthy` means Docker waits for `pg_isready` / `redis-cli ping` to succeed before starting Express. This prevents Node.js from crashing on startup because the database isn't ready yet.

### Why is the worker a separate service?

```yaml
worker:
  command: node src/jobs/worker.js   # Overrides the default CMD
```

The `worker` service uses the same Docker image as `express-app-*` but runs a different command. Benefits:
- **Process isolation**: A memory leak in a background job doesn't crash the API
- **Independent scaling**: Add more workers without adding more API servers
- **Zero-downtime restarts**: Restart workers without dropping HTTP connections

### Internal networking

```yaml
networks:
  ticket-net:
    driver: bridge
```

All containers share the `ticket-net` bridge network. They communicate by **service name** (Docker's internal DNS):
- `express-app-1` connects to Postgres at `postgres:5432` (not `localhost:5432`)
- Nginx proxies to `express-app-1:5000`, `express-app-2:5000`, `express-app-3:5000`

**Only Nginx's port 80** is bound to the host (`"80:80"`). Express instances have no public ports — they're only reachable through Nginx.

---

## 7.4 — PM2 Cluster Mode (local dev alternative)

```javascript
// ecosystem.config.js
{
  name: 'ticket-api',
  instances: 3,
  exec_mode: 'cluster',   // ← Uses Node.js cluster module
}
```

### How Node.js cluster works

```
Master process (PM2)
    │
    ├── Worker 1 (listening on :5000)
    ├── Worker 2 (listening on :5000)  ← All share the same port!
    └── Worker 3 (listening on :5000)
```

The OS uses `SO_REUSEPORT` — multiple processes can bind the same port, and the kernel distributes incoming connections across them (round-robin at the TCP level).

### PM2 vs Docker: Which to use?

| | PM2 | Docker |
|--|-----|--------|
| **Setup** | `npm i -g pm2` | Docker Desktop |
| **Good for** | Local dev, quick testing | Production, CI/CD |
| **Isolation** | Shared OS | True container isolation |
| **Overhead** | ~0 MB | ~50 MB per container |
| **Zero-downtime reload** | ✅ `pm2 reload` | ✅ via health checks |

---

## 7.5 — Security Hardening: Input Sanitization

```javascript
// middleware/sanitize.js
function escapeHtml(str) {
  return str.replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
}
```

### XSS Attack Example (without sanitizer)

```
POST /api/movies
{ "title": "<script>document.cookie='hacked='+document.cookie</script>" }
```

If stored in DB and rendered without escaping:
- React's JSX: `{movie.title}` → React auto-escapes ✅
- `dangerouslySetInnerHTML`: `{__html: movie.title}` → **executes the script** ❌

The sanitizer stores clean data in the DB, so even unsafe rendering is safe.

### NoSQL Injection (without sanitizer)

```
POST /api/auth/login
{ "email": { "$gt": "" }, "password": "anything" }
```

An ORM that passes this to MongoDB would match ALL users (`$gt: ""` matches everything). For PostgreSQL with parameterised queries this specific attack doesn't work, but we still sanitize as defense-in-depth.

---

## 7.6 — Idempotency Keys

### The Problem: Double-charge

```
User clicks "Pay" → Request sent → Network timeout
User clicks "Pay" again (or browser retries)
→ Two POST /api/payments requests arrive at the server
→ Without idempotency: two charges, two bookings confirmed ❌
```

### The Solution: Redis-cached responses

```javascript
// Client sends the SAME UUID for retries
POST /api/payments
Headers: { "Idempotency-Key": "a8f3c2d1-..." }
Body: { booking_id: "...", amount: 500 }

// First request: processed normally, response stored in Redis
// Second request: Redis hit → return cached response, NO re-processing ✅
```

### Implementation detail: `res.json` monkey-patching

```javascript
const originalJson = res.json.bind(res);
res.json = async (body) => {
    // Store in Redis BEFORE sending response
    await redis.setex(redisKey, IDEMPOTENCY_TTL, JSON.stringify({
        statusCode: res.statusCode, body
    }));
    return originalJson(body);  // Then send normally
};
```

We intercept `res.json` so we can cache the response **without changing any controller code**. The middleware is transparent to all route handlers.

### Double safety: Redis + DB UNIQUE constraint

```sql
-- schema.sql
idempotency_key VARCHAR(255) UNIQUE   -- DB-level guard if Redis fails
```

If Redis is down, the middleware fails open (allows the request). The UNIQUE constraint in PostgreSQL then ensures no duplicate payment row can be inserted.

---

## 7.7 — Circuit Breaker with Opossum

### State Machine

```
                    ┌─────────────┐
             ┌─────▶│   CLOSED    │◀────────────────────┐
             │      │ (normal op) │                     │
             │      └──────┬──────┘                     │
             │             │ errorRate > 50%            │
             │             ▼                             │
             │      ┌─────────────┐   success           │
             │      │    OPEN     │────────────┐        │
             │      │ (fail fast) │            │        │
             │      └──────┬──────┘            ▼        │
             │             │ after 30s   ┌──────────┐   │
             │             └────────────▶│ HALF-OPEN│───┘
             │                          └──────────┘
             │                               │
             └───────────────────────────────┘ (fail → back to OPEN)
```

### The `volumeThreshold: 3` detail

```javascript
volumeThreshold: 3   // Need at least 3 calls before calculating error rate
```

Without this: 1 request fails at startup → `errorRate = 100%` → circuit trips immediately. With this: the circuit won't open until at least 3 calls have been made. Prevents false positives during cold start.

### The fallback response

```javascript
paymentBreaker.fallback(() => ({
    status: 'circuit_open',
    message: 'Payment service is temporarily unavailable. Please try again in 30 seconds.'
}));
```

When the circuit is OPEN, `paymentBreaker.fire()` doesn't throw — it returns the fallback value. The route handler checks for `result?.status === 'circuit_open'` and returns a `503` to the client. This is **graceful degradation** instead of an unhandled error.

### Real-world usage

```javascript
// In app.js
const result = await paymentBreaker.fire({ bookingId, amount, method });
```

The circuit breaker wraps `callPaymentGateway()`. You use `.fire()` exactly like a regular function call — the breaker handles the state machine transparently.

---

## 7.8 — Health Check Endpoints

```
GET /health        → { status: 'ok', instance: 'server-1', uptime: 3600 }
GET /health/ready  → checks DB + Redis connectivity (returns 503 if either is down)
GET /health/live   → { status: 'alive' } (simple process liveness)
```

### Why three endpoints?

| Endpoint | Kubernetes term | What it checks | Used by |
|----------|----------------|----------------|---------|
| `/health/live` | Liveness probe | Is the process running? | Restart if dead |
| `/health/ready` | Readiness probe | Can it serve traffic? (DB+Redis OK) | Remove from load balancer if not ready |
| `/health` | — | General status + metrics | Admin dashboards |

Docker Compose uses `/health/live` in its healthcheck config. Nginx uses the `max_fails` passive approach rather than active health checks (it marks a server down when it fails to proxy requests to it).

---

## How to Run Section 7

### Option A: Full Docker Stack

```bash
# Build and start everything
docker-compose up -d --build

# Watch logs
docker-compose logs -f nginx
docker-compose logs -f express-app-1

# Verify load balancing (instance changes each request)
curl http://localhost/api | grep instance
curl http://localhost/api | grep instance   # different instance!
curl http://localhost/api | grep instance   # different instance!

# Check circuit breaker state
curl http://localhost/api/circuit-breaker/stats

# Test payment (with idempotency key)
curl -X POST http://localhost/api/payments \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: test-key-001" \
  -d '{"booking_id": "uuid-here", "amount": 500}'

# Send the SAME request again — returns cached response
curl -X POST http://localhost/api/payments \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: test-key-001" \
  -d '{"booking_id": "uuid-here", "amount": 500}'
# Response includes: "Idempotent-Replayed: true" header
```

### Option B: PM2 (no Docker)

```bash
# Requires Redis + PostgreSQL running locally first
cd server
npx pm2 start ecosystem.config.js
npx pm2 monit       # Real-time dashboard
npx pm2 logs        # All logs
npx pm2 reload ticket-api  # Zero-downtime reload
npx pm2 stop all
```

---

## Section 7 Deliverables Checklist

- [x] **Nginx config** as API Gateway (routes `/api`, `/socket.io`, `/`)
- [x] **Nginx load balancing** across 3 Express instances (`least_conn`)
- [x] **WebSocket sticky sessions** (`ip_hash`)
- [x] **Nginx rate limiting** (3 zones: general, auth, booking)
- [x] **docker-compose.yml** full stack (Nginx + 3×Express + Worker + PG + Redis)
- [x] **Nginx Dockerfile** and **Express Dockerfile**
- [x] **PM2 ecosystem config** (cluster mode alternative)
- [x] **YAML anchors** for DRY environment config
- [x] **Two-layer rate limiting** (Nginx + Express — `bookingLimiter` added)
- [x] **Input sanitization** (XSS escaping + NoSQL operator removal)
- [x] **Idempotency middleware** (Redis-cached responses, 24h TTL)
- [x] **Circuit breaker** (opossum, CLOSED/OPEN/HALF-OPEN, fallback, stats API)
- [x] **Standalone worker entry-point** (`jobs/worker.js`)
- [x] **Health check endpoints** (`/health`, `/health/ready`, `/health/live`)
- [x] **`app.set('trust proxy', 1)`** — required for rate limiting behind Nginx
