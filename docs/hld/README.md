# High-Level Design (HLD) — Online Ticket Booking System

## 1. Problem Statement

Design a **BookMyShow/District-style platform** that allows users to:
- Browse movies and events across cities
- View shows (movie + venue + time) and seat availability
- Select and temporarily lock seats while completing booking
- Make payments and receive confirmed tickets
- View booking history

## 2. Functional Requirements

| # | Requirement | Priority |
|---|------------|----------|
| 1 | User registration and login (JWT-based) | P0 |
| 2 | Browse movies/events with search, filter, pagination | P0 |
| 3 | View shows for a movie by city and date | P0 |
| 4 | View seat map with real-time availability | P0 |
| 5 | Select seats and temporarily lock them (5 min) | P0 |
| 6 | Book seats with payment (simulated) | P0 |
| 7 | View booking history and ticket details | P0 |
| 8 | Admin: Add/edit movies, venues, shows | P1 |
| 9 | Real-time seat updates via WebSocket | P1 |
| 10 | Booking confirmation notifications (email) | P2 |

## 3. Non-Functional Requirements

| Requirement | Target |
|-------------|--------|
| **Latency** | API response < 200ms (p99) |
| **Availability** | 99.9% uptime |
| **Consistency** | Strong consistency for seat booking (no double-booking) |
| **Concurrency** | Handle 10,000+ concurrent users |
| **Throughput** | 5,000 bookings/day |
| **Scalability** | Horizontal scaling of stateless API servers |

## 4. Architecture Diagram

```
┌────────────────┐
│   Client       │
│   (React SPA)  │
└───────┬────────┘
        │ HTTPS
        ▼
┌────────────────────────────────────────────┐
│              NGINX                         │
│   ┌──────────────────────────────────┐     │
│   │        API Gateway Layer         │     │
│   │  • SSL Termination              │     │
│   │  • Rate Limiting                │     │
│   │  • Gzip Compression             │     │
│   │  • Request Routing              │     │
│   └──────────────────────────────────┘     │
│   ┌──────────────────────────────────┐     │
│   │      Load Balancer Layer         │     │
│   │  • Round-Robin / Least Conn     │     │
│   └────────────┬─────────────────────┘     │
└────────────────┼───────────────────────────┘
                 │
     ┌───────────┼───────────┐
     ▼           ▼           ▼
┌─────────┐ ┌─────────┐ ┌─────────┐
│Express 1│ │Express 2│ │Express 3│   ← Stateless, horizontally scalable
│ :5001   │ │ :5002   │ │ :5003   │
└────┬────┘ └────┬────┘ └────┬────┘
     │           │           │
     └───────────┼───────────┘
                 │
    ┌────────────┼────────────────────┐
    │            │                    │
    ▼            ▼                    ▼
┌────────┐  ┌──────────┐     ┌────────────┐
│ Redis  │  │PostgreSQL│     │  BullMQ    │
│        │  │          │     │  Workers   │
│• Cache │  │┌────────┐│     │            │
│• Locks │  ││Primary ││     │• Email Q   │
│• Queue │  ││(Write) ││     │• Booking Q │
│• Session│ │└────────┘│     │• Cleanup   │
│        │  │┌────────┐│     │• DLQ       │
│        │  ││ Read   ││     │            │
│        │  ││Replica ││     └────────────┘
└────────┘  │└────────┘│
            └──────────┘
```

## 5. Component Design

### 5.1 API Server (Express.js)
- **Stateless** — all session data stored in Redis
- Runs as multiple instances behind Nginx load balancer
- Handles REST API requests and WebSocket connections

### 5.2 API Gateway (Nginx)
- Routes requests: `/api/*` → Express, `/` → React, `/socket.io/*` → WebSocket
- SSL termination (HTTPS at gateway, HTTP internally)
- Rate limiting (tiered: general, auth, booking)
- Gzip compression for responses
- Injects `X-Request-ID` for distributed tracing

### 5.3 Database (PostgreSQL)
- **Primary** for all write operations (bookings, seat locks)
- **Read Replica** for read-heavy queries (movie listing, show listing)
- ACID transactions for booking operations
- Optimistic locking with `version` column on `show_seats`

### 5.4 Cache Layer (Redis)
- **Cache**: Movie details, show listings, city data
- **Seat Locks**: Distributed lock with TTL (`SETNX` + `EXPIRE`)
- **Session Store**: JWT refresh tokens
- **Message Queue**: BullMQ backend for job queues

### 5.5 Message Queue (BullMQ)
- **Booking Queue**: Confirmation/cancellation email jobs
- **Cleanup Queue**: Expire stale seat locks, cancel pending bookings
- **Dead Letter Queue**: Failed jobs after 3 retries
- Workers run as separate processes

### 5.6 WebSocket (Socket.IO)
- Real-time seat availability updates
- Pushes `seat-update` events when seats are locked/booked/released

## 6. Data Flow — Booking a Ticket

```
Step 1: User searches for movies
  Client → Nginx → Express → Redis (cache hit?) → PostgreSQL → Response

Step 2: User selects a show and views seat map
  Client → Express → Redis (check seat cache) → PostgreSQL (show_seats) → Response
  Client ← Socket.IO (subscribe to show:{showId} room for live updates)

Step 3: User selects seats → Lock
  Client → Express → Redis SETNX (distributed lock, TTL=300s)
    → If locked by another user → 409 Conflict
    → If available → BEGIN TRANSACTION
      → UPDATE show_seats SET status='locked', locked_by=userId
      → INSERT INTO bookings (status='pending', expires_at=NOW()+5min)
      → INSERT INTO booking_seats
      → COMMIT
    → Socket.IO emit: seat-update {status: 'locked'} to all in room

Step 4: User completes payment (within 5 min)
  Client → Express → Check idempotency_key (prevent double pay)
    → INSERT INTO payments
    → BEGIN TRANSACTION
      → UPDATE bookings SET status='confirmed'
      → UPDATE show_seats SET status='booked'
      → COMMIT
    → Delete Redis seat locks
    → BullMQ: Add 'send-confirmation' job
    → Socket.IO emit: seat-update {status: 'booked'}

Step 5: If payment fails or times out
  Cleanup Worker (runs every 1 min) →
    → Find bookings WHERE status='pending' AND expires_at < NOW()
    → BEGIN TRANSACTION
      → UPDATE bookings SET status='failed'
      → UPDATE show_seats SET status='available'
      → COMMIT
    → Delete Redis seat locks
    → Socket.IO emit: seat-update {status: 'available'}
```

## 7. Capacity Estimation

| Metric | Value |
|--------|-------|
| Daily Active Users | 100,000 |
| Concurrent Users | 10,000 |
| Bookings/day | 5,000 |
| Avg seats/booking | 3 |
| Read:Write ratio | 100:1 |
| Avg API response size | 2 KB |
| Peak QPS (reads) | ~500 |
| Peak QPS (writes) | ~5 |

### Storage Estimation
| Data | Size/year |
|------|----------|
| Users (1M) | ~200 MB |
| Movies (10K) | ~50 MB |
| Shows (500K) | ~100 MB |
| Show Seats (50M) | ~2 GB |
| Bookings (2M) | ~500 MB |
| Total | ~3-5 GB/year |

## 8. Scaling Strategy

| Component | Strategy |
|-----------|----------|
| API Servers | Horizontal scaling (stateless, behind Nginx LB) |
| Database Reads | Read replicas for movie/show listing queries |
| Database Writes | Single primary, vertical scaling if needed |
| Caching | Redis cluster, cache frequently read data |
| Static Assets | CDN (Vercel/Cloudflare) for React app + images |
| Background Jobs | Scale workers independently based on queue depth |
| Seat Locks | Redis with TTL — auto-expires, no manual cleanup needed |

## 9. Trade-offs & Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| SQL vs NoSQL | **PostgreSQL** | ACID transactions are critical for bookings — no double-selling seats |
| Consistency vs Availability | **CP** (Consistency + Partition tolerance) | A seat MUST NOT be sold twice; brief unavailability is acceptable |
| Push vs Pull (seat updates) | **Push (WebSocket)** | Users need instant feedback when seats are locked by others |
| Seat locking approach | **Redis SETNX + DB optimistic lock** | Redis for speed/TTL, DB for durability |
| Message queue | **BullMQ (Redis-based)** | Zero extra infrastructure — reuses existing Redis |
| API Gateway | **Nginx** | Lightweight, battle-tested, handles routing + LB + rate limiting |
| Session management | **Stateless JWT + Redis refresh tokens** | Enables horizontal scaling of API servers |

## 10. Failure Scenarios & Mitigations

| Scenario | Mitigation |
|----------|-----------|
| Redis goes down | Circuit breaker pattern; fallback to DB-only locking |
| Payment gateway timeout | Idempotency keys prevent double charges; retry with backoff |
| Server crash mid-booking | Cleanup cron releases stale locks; booking stays 'pending' and auto-expires |
| Database failover | Read replica promotes to primary; brief write downtime |
| Concurrent seat selection | Redis SETNX ensures only one user can lock a seat; 409 for others |
| DDoS / traffic spike | Nginx rate limiting at gateway + Express rate limiting at app level |

---

> **Status**: Initial draft — will be refined with diagrams on Excalidraw on Day 10.
> 
> **Next Steps**: 
> - Create architecture diagram on [Excalidraw](https://excalidraw.com)
> - Add sequence diagrams for key flows
> - Finalize capacity estimation based on actual data
