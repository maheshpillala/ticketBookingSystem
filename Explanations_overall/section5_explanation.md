# 📌 Section 5 — Caching with Redis + Performance Optimization

> **Days 11-12** | Cache-aside pattern, TTL-based expiry, cache invalidation, compound indexes, connection pooling

---

## 🏗️ What Was Built

### New Files Created

| File | Purpose |
|------|---------|
| [`cache.js`](../server/src/utils/cache.js) | Central cache utility — Cache-Aside pattern, key generators, TTL constants, SCAN-based pattern invalidation |
| [`performanceLogger.js`](../server/src/middleware/performanceLogger.js) | Middleware that measures response times + adds `X-Response-Time` header |
| [`migration_section5.sql`](../server/src/config/migration_section5.sql) | Compound + partial indexes for the most frequent query patterns |

### Files Modified

| File | Changes |
|------|---------|
| [`movieService.js`](../server/src/services/movieService.js) | `listMovies` + `getMovieById` → cached. `create/update/delete` → invalidate caches |
| [`showService.js`](../server/src/services/showService.js) | `getShowsForMovie` (2min TTL) + `getShowSeatMap` (30s TTL) → cached. `createShow` → invalidate |
| [`venueService.js`](../server/src/services/venueService.js) | `listCities` (1hr TTL) + `listVenues` (5min TTL) → cached. `createVenue/Screen` → invalidate |
| [`bookingService.js`](../server/src/services/bookingService.js) | Added cache invalidation on lock, confirm, cancel, and expiry (seat status changes) |
| [`venueController.js`](../server/src/controllers/venueController.js) | Adjusted to handle the new cached response wrapper |
| [`app.js`](../server/src/app.js) | Added `responseTimeLogger` middleware + `GET /api/cache/stats` endpoint |

---

## 🧠 Key Concepts Explained

### 1. Cache-Aside (Lazy Loading) Pattern

This is the most common caching strategy used at companies like Netflix, Amazon, and Uber.

```
Client Request
     │
     ▼
┌─────────┐   1. GET key    ┌───────┐
│ Express │ ───────────────▶│ Redis │
│   API   │                 │ Cache │
└────┬────┘                 └───┬───┘
     │                          │
     │  2a. Cache HIT ◀─────── │  (~0.1ms)
     │      → Return data       │
     │      → Skip DB entirely  │
     │                          │
     │  2b. Cache MISS ◀─────── │
     │      │                   │
     │      ▼                   │
     │  ┌────────┐              │
     │  │ PostgreSQL │          │
     │  │  (DB)  │              │
     │  └───┬────┘              │
     │      │  3. Query result  │
     │      │  4. SETEX ───────▶│  (store with TTL)
     │      │                   │
     │  ◀───┘  5. Return data   │
     ▼                          │
 Response                       │
```

The key insight: **Redis is in-memory (~0.1ms) vs PostgreSQL is disk-based (~5-20ms)**. For read-heavy endpoints like movie listings and seat maps, this gives a **50-200x speedup** on cache hits.

### 2. TTL Strategy — Why Different TTLs?

| Data | TTL | Reasoning |
|------|-----|-----------|
| City list | **1 hour** | Cities never change. Longest TTL = most cache hits. |
| Movie list | **5 min** | Movies update occasionally (new releases). |
| Movie detail | **10 min** | Individual movie data rarely changes. |
| Shows for movie | **2 min** | New shows might be added. Moderate volatility. |
| **Seat map** | **30 sec** | Seats change on every lock/booking. Shortest TTL. |

> **Why not just cache everything for 1 hour?** Because stale seat maps mean users see a seat as "available" but it's actually locked — leading to failed bookings and frustration. The 30s TTL for seats is a **trade-off**: short enough to stay fresh, long enough to prevent thundering herd (100 users hitting DB simultaneously).

### 3. Cache Invalidation — The "Hard Problem"

> "There are only two hard things in Computer Science: cache invalidation and naming things." — Phil Karlton

Our strategy: **Invalidate on Write**

```
User creates a movie (POST /api/movies)
     │
     ▼
  Insert into PostgreSQL
     │
     ▼
  Delete all keys matching "movies:list:*"  ← Pattern invalidation
     │
     ▼
  Next GET /api/movies request → cache MISS → fetches fresh data from DB
```

**Why pattern invalidation?** When a movie is added, EVERY cached movie list (different pages, filters, search terms) becomes stale. Pattern `movies:list:*` matches them all.

**Why `SCAN` instead of `KEYS`?** The Redis `KEYS` command is O(N) and blocks the entire Redis server. In production with millions of keys, it freezes everything. `SCAN` is incremental — it returns batches without blocking.

### 4. Seat Map Cache — The Highest Impact Cache

The seat map (`GET /api/shows/:id/seats`) is the most critical endpoint because:
1. **Most frequently called** — every user on the seat selection page polls this
2. **Most expensive query** — JOINs across 4 tables (shows, movies, screens, seats, show_seats)
3. **Most time-sensitive** — users expect instant visual feedback

```
Without cache:     100 users × 5-20ms DB query  = DB under heavy load
With 30s cache:    100 users × 0.1ms Redis GET   = 1 DB query per 30 seconds
```

But seats change constantly (locks, bookings, releases), so we **explicitly invalidate** the cache in every booking operation:

```javascript
// In bookingService.js — after ANY seat status change:
await cacheDel(CACHE_KEYS.seatMap(showId));  // Delete seats:{showId}
```

This gives us the best of both worlds: fast reads + consistent data.

### 5. `_fromCache` Flag

Every cached response includes `_fromCache: true/false`. This is for debugging only — it tells you whether the response came from Redis or PostgreSQL:

```json
{
  "status": "success",
  "data": {
    "movies": [...],
    "_fromCache": true  // ← This came from Redis, not DB
  }
}
```

### 6. Database Optimizations

#### Compound Indexes

```sql
-- Before: Two separate lookups
CREATE INDEX idx_movies_is_active ON movies(is_active);
CREATE INDEX idx_movies_genre ON movies(genre);
-- PostgreSQL picks ONE index, then filters the rest in memory

-- After: One compound index, one lookup
CREATE INDEX idx_movies_active_genre_language ON movies(is_active, genre, language);
-- PostgreSQL uses the full index — much faster
```

#### Partial Indexes

```sql
-- Only index rows that match a condition
CREATE INDEX idx_show_seats_status_locked_at
  ON show_seats(status, locked_at)
  WHERE status = 'locked';  -- Only locked rows!
```

Why partial indexes? The `show_seats` table has millions of rows, but the stale-lock cleanup cron only cares about `locked` rows. A partial index is smaller and faster.

#### Connection Pooling (Already Configured)

The pool was already set up in [`db.js`](../server/src/config/db.js) with:
- `max: 20` — maximum 20 concurrent DB connections
- `min: 5` — always keep 5 connections warm
- `idleTimeoutMillis: 30000` — close idle connections after 30s

### 7. Performance Logger

The [`performanceLogger.js`](../server/src/middleware/performanceLogger.js) middleware adds:
- `X-Response-Time` header to every response
- Color-coded console output:
  - 🟢 < 50ms (likely cache hit)
  - 🟡 50-200ms (DB query)
  - 🔴 > 200ms (needs optimization)

### 8. Cache Stats Endpoint

`GET /api/cache/stats` returns:
```json
{
  "status": "success",
  "data": {
    "total_keys": 42,
    "used_memory": "1.2MB",
    "status": "connected"
  }
}
```

---

## 🔄 Cache Invalidation Map

This shows exactly which cache keys are invalidated by each write operation:

```mermaid
graph LR
    subgraph "Write Operations"
        A["Create Movie"]
        B["Update Movie"]
        C["Delete Movie"]
        D["Create Show"]
        E["Lock Seats"]
        F["Confirm Booking"]
        G["Cancel Booking"]
        H["Create Venue"]
        I["Expire Stale Locks"]
    end

    subgraph "Invalidated Cache Keys"
        M["movies:list:*"]
        N["movie:{id}"]
        S["shows:{movieId}:*"]
        T["seats:{showId}"]
        V["venues:list:*"]
        W["shows:*"]
    end

    A --> M
    B --> M
    B --> N
    B --> S
    C --> M
    C --> N
    D --> S
    E --> T
    E --> S
    F --> T
    F --> W
    G --> T
    G --> W
    H --> V
    I --> T
    I --> W
```

---

## 📁 Full File Tree (Section 5 additions highlighted)

```
server/src/
├── config/
│   ├── db.js                        # Connection pool (already had min:5/max:20)
│   ├── redis.js                     # Redis client
│   ├── schema.sql                   # Base schema + indexes
│   ├── migration_section5.sql       # ⭐ NEW: Compound + partial indexes
│   ├── migrate.js
│   └── seed.js
├── controllers/
│   ├── movieController.js           # No changes needed
│   ├── showController.js            # No changes needed
│   ├── venueController.js           # ✏️ MODIFIED: adjusted for cached wrapper
│   └── bookingController.js         # No changes needed
├── middleware/
│   ├── auth.js
│   ├── errorHandler.js
│   ├── rateLimiter.js
│   ├── performanceLogger.js         # ⭐ NEW: X-Response-Time + color logs
│   └── validators.js
├── services/
│   ├── movieService.js              # ✏️ MODIFIED: cacheAside on reads, invalidate on writes
│   ├── showService.js               # ✏️ MODIFIED: cacheAside on reads, invalidate on writes
│   ├── venueService.js              # ✏️ MODIFIED: cacheAside on reads, invalidate on writes
│   ├── bookingService.js            # ✏️ MODIFIED: cache invalidation on seat changes
│   └── authService.js
├── utils/
│   ├── AppError.js
│   ├── responseHelper.js
│   └── cache.js                     # ⭐ NEW: Cache-Aside utility, key generators, TTLs
├── app.js                           # ✏️ MODIFIED: perf logger + /api/cache/stats
```

---

## ✅ Section 5 Deliverables Checklist

- [x] Redis caching layer for all read-heavy endpoints
- [x] Cache invalidation on writes
- [x] Database indexes verified and optimized (compound + partial indexes)
- [x] Connection pooling configured (was already done in db.js)
- [x] Response time measurement (X-Response-Time header + color-coded logs)
