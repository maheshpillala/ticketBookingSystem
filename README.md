# Online Ticket Booking

A Node.js and Express API for browsing shows, holding seats and confirming bookings. The backend uses PostgreSQL for booking records and Redis for temporary holds. Socket.IO sends seat updates to connected clients, and BullMQ workers process background jobs.

## How the system handles competing reservations

1. The booking service tries to acquire a time-limited Redis lock for each requested seat.
2. A PostgreSQL transaction checks the seat version before updating it. If one seat is unavailable, the request fails as a group.
3. The customer can confirm or cancel the pending booking. Expired holds free the seats for other customers.

See the [booking service](server/src/services/bookingService.js), [database schema](server/src/config/schema.sql), [API routes](server/src/routes/bookingRoutes.js) and [architecture notes](docs/hld/README.md).

## Local development

The repository contains the backend, NGINX configuration, Postman requests and design notes. The roadmap below also describes planned features, including a separate React client. Payments are simulated.

1. Install Docker with Compose. From a fresh checkout, copy the template with `cp server/.env.example server/.env`.
2. In `server/.env`, set `DB_PASSWORD`, `JWT_SECRET` and `JWT_REFRESH_SECRET` to three different random values. Run `openssl rand -hex 32` separately for each. Replace `REPLACE_WITH_DB_PASSWORD` in `DATABASE_URL` with the database password if running Node.js outside Docker.
3. Run `docker compose --env-file server/.env up -d --build`. The local stack uses ports 80, 5432 and 6379. PostgreSQL loads the schema on first initialization.
4. Check readiness with `curl http://localhost/health/ready`. For sample data in a fresh development database, run `docker compose --env-file server/.env exec express-app-1 npm run seed` once.
5. Import the [Postman collection](postman_collection.json) and set its base URL to `http://localhost` when using the gateway. The sample accounts are for local testing only.
6. Stop the stack with `docker compose --env-file server/.env down`.

## Development roadmap and original implementation notes

The following planning material includes examples and future work. For the current service definitions, use [docker-compose.yml](docker-compose.yml).

---

# 🎬 Online Ticket Booking System — BookMyShow Clone

> A full-stack system design project covering **HLD, LLD, APIs, database design, caching, concurrency, async processing, event-driven architecture, and scalability** — built with free resources in 15 days.

---

## 🛠️ Tech Stack (All Free)

| Layer | Technology | Why |
|-------|-----------|-----|
| **Frontend** | React.js (Vite) | Fast dev server, modern tooling |
| **Backend** | Node.js + Express.js | Lightweight, widely used |
| **Database** | PostgreSQL (via [Neon.tech](https://neon.tech) free tier or local Docker) | Relational data, ACID for bookings |
| **Cache** | Redis (via [Upstash](https://upstash.com) free tier or local Docker) | Session, seat locks, caching |
| **Message Queue** | BullMQ (Redis-based) | Background jobs — emails, notifications |
| **Auth** | JWT (jsonwebtoken) | Stateless token-based auth |
| **Real-time** | Socket.IO | Live seat availability updates |
| **Logging** | Winston | Structured logging |
| **API Docs** | Swagger (swagger-jsdoc + swagger-ui-express) | Auto-generated API documentation |
| **Diagrams** | [Excalidraw](https://excalidraw.com) / [draw.io](https://draw.io) | HLD & LLD diagrams (free) |
| **Event Streaming** | Redpanda (Kafka-compatible) | Domain events, event-driven architecture |
| **Search** | Elasticsearch (via Docker) | Full-text movie search, autocomplete |
| **NoSQL (Write-heavy)** | Cassandra (via Docker) | Audit logs, analytics, high-write workloads |
| **CDC** | Debezium | Change Data Capture: PostgreSQL → Kafka → Elasticsearch |
| **Deployment** | [Render.com](https://render.com) / [Railway.app](https://railway.app) free tier | Free hosting |
| **Version Control** | GitHub | Code + documentation |

---

## 📅 30-Day Execution Plan (2 hours/day)

### Start Date: Sept 22, 2026 → End Date: Oct 21, 2026
### ⏱️ Daily Commitment: **2 hours/day** | Total: **~60 hours**

---

### 📆 Week-by-Week Overview

| Week | Days | Phase | Focus |
|------|------|-------|-------|
| **Week 1** | Days 1-5 | 🏗️ Foundation | Project setup, DB schema, Express server, JWT auth |
| **Week 2** | Days 6-10 | 🔧 Core APIs | Movies/Shows CRUD, seat locking, booking flow, payment |
| **Week 3** | Days 11-15 | ⚡ Performance | Redis caching, WebSocket, BullMQ queues, background jobs |
| **Week 4** | Days 16-20 | 🛡️ Infrastructure | Nginx (API Gateway + LB), security, logging, Swagger |
| **Week 5** | Days 21-25 | 🎨 Frontend + Docs | React UI, seat map, booking flow, HLD/LLD documentation |
| **Week 6** | Days 26-30 | 🚀 Advanced | Kafka, Elasticsearch, Cassandra, CDC pipeline, final integration |

---

### 📋 30-Day Calendar (2 hrs/day)

> Click on each day's **Section Link** to jump to the detailed code, configs, and architecture diagrams.

---

#### 🏗️ Week 1 — Foundation (Days 1-5)

> You're building the skeleton that everything else plugs into. By end of Week 1 you'll have a running Express server with a database, auth system, and the ability to register/login users.

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **1** | 🗂️ Project Setup | [Section 1](#-section-1--project-setup--database-design--hld-start) | Folder structure, `package.json`, `.env`, `.gitignore`, Docker Compose (PostgreSQL + Redis) | **Containerization** — Docker lets you spin up databases in seconds. `.env` separation follows **12-factor app** methodology. This is how production projects are structured. |
| **2** | 🗄️ Database Design | [Section 1](#-section-1--project-setup--database-design--hld-start) | Schema SQL (11 tables, 20+ indexes), migration script, seed script with test data | **Database Design** — The most important skill in system design. You'll learn normalization, foreign keys, CHECK constraints, composite unique keys, and why **indexing** makes queries 100x faster. |
| **3** | 🖥️ Express Server + HLD | [Section 1](#-section-1--project-setup--database-design--hld-start) | Middleware stack (Helmet, CORS, Morgan, JSON parser), health check endpoints, start HLD doc | **Middleware Pattern** — Requests flow through a pipeline. Health checks (`/health/ready`) tell load balancers which instances are alive. HLD is the document you present in interviews. |
| **4** | 🔐 Auth — Register & Login | [Section 2](#-section-2--backend-foundation--auth-apis) | JWT token generation, bcrypt password hashing, register/login APIs, input validation | **Authentication** — JWT (JSON Web Tokens) enable stateless auth so your API servers can scale horizontally. bcrypt with 12 salt rounds makes passwords uncrackable. |
| **5** | 🛡️ Auth — Middleware & RBAC | [Section 2](#-section-2--backend-foundation--auth-apis) | `verifyToken` middleware, `authorize('admin')` guard, profile API, refresh token rotation | **Authorization (RBAC)** — Different users get different access (admin vs user). Refresh tokens let users stay logged in without storing sessions on the server. |

---

#### 🔧 Week 2 — Core APIs (Days 6-10)

> This is the heart of the system — the booking engine. By end of Week 2 you'll have a working ticket booking flow: browse movies → select show → lock seats → pay → confirm.

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **6** | 🎬 Movie APIs | [Section 3](#-section-3--core-apis-movies-venues-shows) | CRUD for movies (admin-only create/update/delete), pagination, filtering by genre/language, search | **REST API Design** — You'll implement proper RESTful endpoints with query params, status codes, and error handling. Pagination prevents loading millions of rows at once. |
| **7** | 🏢 Venue & Show APIs | [Section 3](#-section-3--core-apis-movies-venues-shows) | Venues, screens, seats, shows CRUD, seat availability endpoint (`GET /shows/:id/seats`) | **Relational Data Modeling** — Shows link movies to screens at specific times. The seat availability query is the most frequently hit endpoint — it needs to be fast. |
| **8** | 🔒 Seat Locking | [Section 4](#-section-4--seat-locking--booking-flow-core-concurrency) | Redis `SETNX` for distributed seat locks (5 min TTL), DB optimistic locking (`version` column), lock/release APIs | **Concurrency Control** — The #1 interview question: "How do you prevent two users from booking the same seat?" You'll implement **distributed locking** (Redis) + **optimistic locking** (DB). |
| **9** | 🎫 Booking Flow | [Section 4](#-section-4--seat-locking--booking-flow-core-concurrency) | Create booking with DB transaction, state machine (`pending→confirmed→failed→cancelled`), booking history API | **State Machines + ACID Transactions** — Bookings go through defined states. `BEGIN → UPDATE seats → INSERT booking → COMMIT` ensures all-or-nothing. If any step fails, `ROLLBACK` undoes everything. |
| **10** | 💳 Payment Flow | [Section 4](#-section-4--seat-locking--booking-flow-core-concurrency) | Simulated payment gateway, idempotency keys (prevent double-charge), confirm/fail booking logic, auto-expiry | **Idempotency** — If a user clicks "Pay" twice, the `idempotency_key UNIQUE` constraint prevents charging them twice. Auto-expiry releases locked seats if payment times out. |

---

#### ⚡ Week 3 — Performance & Async (Days 11-15)

> Your APIs work, but they're slow and synchronous. This week you add caching (100x faster reads), real-time updates (WebSocket), and background processing (message queues).

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **11** | ⚡ Redis Caching | [Section 5](#-section-5--caching-with-redis--performance-optimization) | Cache movies, shows, seat availability in Redis. Cache-aside pattern with TTL. `SETEX` for auto-expiry | **Caching** — Most reads hit Redis (in-memory, ~0.1ms) instead of PostgreSQL (disk, ~5ms). Cache-aside pattern: check cache → miss → query DB → store in cache → return. |
| **12** | 🔄 Cache Invalidation | [Section 5](#-section-5--caching-with-redis--performance-optimization) | Invalidate cache on writes, compound DB indexes, connection pooling, `EXPLAIN ANALYZE` for query optimization | **Cache Invalidation** — "The two hardest problems in CS: cache invalidation and naming things." When data changes, the cache must be updated or deleted. You'll also tune DB queries with `EXPLAIN`. |
| **13** | 📡 WebSocket | [Section 6](#-section-6--real-time-seat-updates--message-queues--background-jobs) | Socket.IO server, room-based events (`show:{showId}`), real-time seat status push to all viewers | **Real-time Communication** — When User A locks a seat, all other users viewing the same show see it turn grey instantly. Push (WebSocket) is better than pull (polling every 2 seconds). |
| **14** | 📬 BullMQ — Queues | [Section 6](#-section-6--real-time-seat-updates--message-queues--background-jobs) | Queue definitions, producer (API adds jobs), worker (separate process), email confirmation job | **Message Queues** — Sending emails takes 2-3 seconds. Without queues, the user waits. With BullMQ, the API adds a job to the queue and responds instantly. A worker processes it later. |
| **15** | ⏰ BullMQ — Crons & DLQ | [Section 6](#-section-6--real-time-seat-updates--message-queues--background-jobs) | Repeatable cron: cleanup stale locks every 1 min, expire pending bookings. Dead letter queue for failed jobs | **Background Jobs + Dead Letter Queue** — Cron jobs auto-release seats locked > 5 minutes. If a job fails 3 times, it goes to the DLQ instead of being lost — you can inspect and retry later. |

---

#### 🛡️ Week 4 — Infrastructure (Days 16-20)

> Your app works but runs as a single instance. This week you add Nginx (API gateway + load balancer), security hardening, fault tolerance patterns, and observability.

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **16** | 🌐 Nginx — API Gateway | [Section 7](#-section-7--nginx-api-gateway--load-balancer--security--fault-tolerance) | Nginx reverse proxy config, route `/api` → Express, `/` → React, gzip compression, rate limiting zones | **API Gateway** — Single entry point for all requests. Handles SSL termination, compression, rate limiting at the edge. Clients never talk directly to Express — Nginx sits in front. |
| **17** | ⚖️ Nginx — Load Balancer | [Section 7](#-section-7--nginx-api-gateway--load-balancer--security--fault-tolerance) | Docker multi-instance (3×Express on ports 5001-5003), Nginx upstream round-robin, PM2 cluster mode | **Load Balancing + Horizontal Scaling** — One server handles ~1000 req/sec. Three servers behind Nginx handle ~3000. Adding more is as simple as adding lines to the upstream block. This is how Netflix scales. |
| **18** | 🔐 Security Hardening | [Section 7](#-section-7--nginx-api-gateway--load-balancer--security--fault-tolerance) | Helmet (15+ security headers), CORS whitelist, input sanitization (XSS/SQL injection prevention), 2-layer rate limiting | **Defense in Depth** — Security isn't one thing; it's layers. Rate limiting at Nginx (network level) AND Express (app level). Helmet prevents clickjacking, XSS, MIME sniffing attacks. |
| **19** | 🛟 Fault Tolerance | [Section 7](#-section-7--nginx-api-gateway--load-balancer--security--fault-tolerance) | Circuit breaker (`opossum` library), per-instance health checks, idempotency middleware, retry with backoff | **Circuit Breaker Pattern** — If PostgreSQL goes down, don't keep sending queries (that makes it worse). The circuit "opens" after 5 failures and returns cached/fallback responses for 30 seconds. |
| **20** | 📊 Logging & Swagger | [Section 8](#-section-8--logging-monitoring--api-documentation) | Winston structured logger (JSON), correlation IDs (`X-Request-ID`), request duration, Swagger UI at `/api-docs` | **Observability** — In production, `console.log` is useless. Winston gives structured JSON logs with timestamps, levels, and correlation IDs so you can trace a request across services. Swagger gives you free API docs. |

---

#### 🎨 Week 5 — Frontend + Documentation (Days 21-25)

> Time to build the visual layer. Your backend is fully functional — now you create the React UI that users interact with. The week ends with the HLD/LLD docs you'll present in interviews.

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **21** | 🏠 React — Home Page | [Section 9](#-section-9--react-frontend) | Vite + React project setup, home page with movie cards, search bar, genre/language filters | **Frontend Architecture** — Vite gives instant hot reload. Component-based architecture (MovieCard, SearchBar, FilterPanel) makes code reusable. This is the first thing users see. |
| **22** | 🎥 React — Movie Detail | [Section 9](#-section-9--react-frontend) | Movie detail page (poster, description, rating), show selection by date/venue, "Book Now" flow | **API Integration** — Frontend calls your REST APIs (`GET /api/movies/:id`, `GET /api/shows?movieId=X&date=Y`). Error states, loading spinners, and empty states make the UX professional. |
| **23** | 💺 React — Seat Map | [Section 9](#-section-9--react-frontend) | Interactive seat map (grid layout, color-coded), WebSocket for live updates, 5-minute countdown timer | **Real-time UI** — The seat map is the star feature. Green = available, yellow = locked by others (via WebSocket), red = booked. The countdown timer creates urgency and prevents indefinite seat holding. |
| **24** | 🔑 React — Auth & Dashboard | [Section 9](#-section-9--react-frontend) | Login/register forms, JWT token management, booking history page, admin dashboard (add/edit movies) | **Client-Side Auth** — JWT stored in localStorage/httpOnly cookies. Axios interceptors auto-attach tokens. Protected routes redirect unauthenticated users to login. |
| **25** | 📄 HLD & LLD Docs | [Section 10](#-section-10--hld--lld-documentation--final-polish) | Architecture diagram (Excalidraw), data flow diagrams, sequence diagrams, API spec, trade-offs table, capacity estimation | **The Interview Document** — This is what you walk through in a 45-minute system design interview. HLD = high-level architecture. LLD = class diagrams, DB schema, API contracts. Trade-offs show you can reason about decisions. |

---

#### 🚀 Week 6 — Advanced Systems (Days 26-30)

> The final week takes your project from "good" to "exceptional." You add event-driven architecture (Kafka), full-text search (Elasticsearch), NoSQL analytics (Cassandra), and a CDC data pipeline — concepts that separate senior from junior engineers.

| Day | Topic | Section | What You'll Build | Why It Matters (System Design) |
|-----|-------|---------|-------------------|-------------------------------|
| **26** | 📨 Kafka — Producer | [Section 11](#-section-11--apache-kafka-redpanda--event-driven-architecture) | Redpanda (Kafka-compatible) Docker setup, domain event topics (`booking-events`, `payment-events`), Kafka producer, event schema with versioning | **Event-Driven Architecture** — Instead of services calling each other directly, they publish events. "Booking confirmed" → email service, analytics service, search service all react independently. Loose coupling = easier to scale. |
| **27** | 📨 Kafka — Consumers | [Section 11](#-section-11--apache-kafka-redpanda--event-driven-architecture) | Notification consumer, analytics consumer (separate consumer groups), fan-out pattern, refactor BullMQ email → Kafka | **Consumer Groups + Fan-out** — The same event goes to multiple independent consumers. `notification-group` sends emails, `analytics-group` writes to Cassandra, `search-group` updates Elasticsearch. Each group processes at its own pace. |
| **28** | 🔍 Elasticsearch | [Section 12](#-section-12--elasticsearch--full-text-search) | ES + Kibana Docker, movie index with proper mapping, full-text search API (fuzzy matching, typo-tolerant), autocomplete, Kafka→ES sync consumer | **Full-Text Search** — PostgreSQL's `LIKE '%pushpa%'` is slow and can't handle typos. Elasticsearch gives you Google-like search: "puhspa" still finds "Pushpa 2". Autocomplete (`search_as_you_type`) gives instant suggestions. |
| **29** | 📊 Cassandra + CDC | [Section 13](#-section-13--cassandra--audit-logs--analytics) / [Section 14](#-section-14--cdc-pipeline-postgresql--kafka--elasticsearch) | Cassandra Docker, audit log + analytics tables (query-first design), Debezium CDC setup, PostgreSQL WAL→Kafka→Elasticsearch auto-sync pipeline | **NoSQL + Change Data Capture** — Cassandra handles 100K+ writes/sec (audit logs). CDC (Debezium) watches PostgreSQL's WAL and auto-publishes changes to Kafka — no code changes needed. If the app crashes after a DB write, CDC still captures it. |
| **30** | 🎯 Final Integration | [Section 15](#-section-15--integration-final-architecture--updated-hldlld) | All 12 Docker services running, end-to-end flow test (book→Kafka→email+audit+search), updated HLD/LLD with event-driven architecture, demo recording | **System Integration** — The final test: does everything work together? 12 services (Nginx, 3×Express, Worker, PG, Redis, Kafka, ES, Cassandra, Debezium, Kibana) all running via one `docker-compose up -d`. This is your portfolio showpiece. |

---

### 🗺️ Section Mapping

> The detailed sections below contain **all the code, configs, and architecture diagrams** for each topic.
> Each section maps to your 2-hour days as follows:

| Detailed Section Below | Your 2-Hour Days | Concepts You'll Learn |
|------------------------|------------------|----------------------|
| [Section 1: Project Setup + DB + HLD](#-section-1--project-setup--database-design--hld-start) | Days 1-3 | Containerization, DB design, indexing, middleware |
| [Section 2: Auth APIs](#-section-2--backend-foundation--auth-apis) | Days 4-5 | JWT, bcrypt, RBAC, refresh tokens |
| [Section 3: Movie/Venue/Show APIs](#-section-3--core-apis-movies-venues-shows) | Days 6-7 | REST design, pagination, relational modeling |
| [Section 4: Seat Locking + Booking](#-section-4--seat-locking--booking-flow-core-concurrency) | Days 8-10 | Distributed locking, ACID, idempotency |
| [Section 5: Redis Caching](#-section-5--caching-with-redis--performance-optimization) | Days 11-12 | Cache-aside, TTL, cache invalidation |
| [Section 6: WebSocket + Queues](#-section-6--real-time-seat-updates--message-queues--background-jobs) | Days 13-15 | Push vs pull, message queues, DLQ |
| [Section 7: Nginx + Security](#-section-7--nginx-api-gateway--load-balancer--security--fault-tolerance) | Days 16-19 | API gateway, load balancing, circuit breaker |
| [Section 8: Logging + Swagger](#-section-8--logging-monitoring--api-documentation) | Day 20 | Observability, correlation IDs |
| [Section 9: React Frontend](#-section-9--react-frontend) | Days 21-24 | SPA architecture, real-time UI |
| [Section 10: HLD + LLD Docs](#-section-10--hld--lld-documentation--final-polish) | Day 25 | System design interview prep |
| [Section 11: Kafka (Redpanda)](#-section-11--apache-kafka-redpanda--event-driven-architecture) | Days 26-27 | Event streaming, domain events, fan-out |
| [Section 12: Elasticsearch](#-section-12--elasticsearch--full-text-search) | Day 28 | Full-text search, autocomplete |
| [Section 13: Cassandra](#-section-13--cassandra--audit-logs--analytics) + [Section 14: CDC](#-section-14--cdc-pipeline-postgresql--kafka--elasticsearch) | Day 29 | NoSQL, CDC, WAL-based streaming |
| [Section 15: Integration](#-section-15--integration-final-architecture--updated-hldlld) | Day 30 | End-to-end system integration |

## 📌 Section 1 — Project Setup + Database Design + HLD Start

**📅 Maps to: Day 1 + Day 2 + Day 3** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 1** | 2 hrs | Folder structure, `package.json`, `.env`, Docker Compose, install deps |
| **Day 2** | 2 hrs | Schema SQL (11 tables + indexes), migration script, seed script |
| **Day 3** | 2 hrs | Express `app.js`, middleware stack, health checks, start HLD doc |

### Goals
- [x] Initialize project structure (monorepo)
- [ ] Design database schema (PostgreSQL)
- [ ] Set up development environment
- [ ] Start High-Level Design document

### Tasks

#### 1.1 Project Initialization
```bash
# Root project structure
ticketBookingSystem/
├── client/                # React frontend (Vite)
├── server/                # Express backend
│   ├── src/
│   │   ├── config/        # DB, Redis, env configs
│   │   ├── controllers/   # Route handlers
│   │   ├── middleware/     # Auth, error handling, rate limit
│   │   ├── models/        # Sequelize/Prisma models
│   │   ├── routes/        # API routes
│   │   ├── services/      # Business logic
│   │   ├── jobs/          # Background job processors (BullMQ workers)
│   │   ├── queues/        # Queue definitions & producers
│   │   ├── utils/         # Helpers
│   │   └── app.js         # Express app entry
│   ├── ecosystem.config.js # PM2 cluster config
│   ├── package.json
│   └── .env
├── nginx/                 # Nginx API Gateway + Load Balancer
│   ├── nginx.conf         # Main config (reverse proxy + upstream LB)
│   ├── conf.d/
│   │   └── default.conf   # Server block with routing rules
│   └── Dockerfile         # Nginx Docker image
├── docs/                  # HLD, LLD, diagrams
│   ├── hld/
│   └── lld/
├── docker-compose.yml     # Full infra: Nginx + Express×3 + PostgreSQL + Redis
└── README.md
```

#### 1.2 Database Schema Design (PostgreSQL)
Design these tables:

```sql
-- Users table
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(15),
    role VARCHAR(20) DEFAULT 'user',  -- 'user' | 'admin'
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Cities table
CREATE TABLE cities (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    state VARCHAR(100)
);

-- Venues / Theatres
CREATE TABLE venues (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    city_id INTEGER REFERENCES cities(id),
    address TEXT,
    total_screens INTEGER DEFAULT 1
);

-- Screens within a venue
CREATE TABLE screens (
    id SERIAL PRIMARY KEY,
    venue_id INTEGER REFERENCES venues(id),
    name VARCHAR(50) NOT NULL,       -- "Screen 1", "IMAX"
    total_seats INTEGER NOT NULL
);

-- Seats in a screen (fixed layout)
CREATE TABLE seats (
    id SERIAL PRIMARY KEY,
    screen_id INTEGER REFERENCES screens(id),
    row_label CHAR(1) NOT NULL,      -- 'A', 'B', 'C'
    seat_number INTEGER NOT NULL,
    seat_type VARCHAR(20) DEFAULT 'regular',  -- 'regular' | 'premium' | 'vip'
    UNIQUE(screen_id, row_label, seat_number)
);

-- Movies / Events
CREATE TABLE movies (
    id SERIAL PRIMARY KEY,
    title VARCHAR(300) NOT NULL,
    description TEXT,
    duration_minutes INTEGER,
    genre VARCHAR(100),
    language VARCHAR(50),
    rating VARCHAR(10),              -- 'U', 'UA', 'A'
    poster_url TEXT,
    release_date DATE,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT NOW()
);

-- Shows (a movie playing at a screen at a time)
CREATE TABLE shows (
    id SERIAL PRIMARY KEY,
    movie_id INTEGER REFERENCES movies(id),
    screen_id INTEGER REFERENCES screens(id),
    show_time TIMESTAMP NOT NULL,
    price_regular DECIMAL(10,2),
    price_premium DECIMAL(10,2),
    price_vip DECIMAL(10,2),
    is_active BOOLEAN DEFAULT true,
    UNIQUE(screen_id, show_time)
);

-- Show Seats (per-show seat status)
CREATE TABLE show_seats (
    id SERIAL PRIMARY KEY,
    show_id INTEGER REFERENCES shows(id),
    seat_id INTEGER REFERENCES seats(id),
    status VARCHAR(20) DEFAULT 'available',  -- 'available' | 'locked' | 'booked'
    locked_at TIMESTAMP,
    locked_by UUID REFERENCES users(id),
    version INTEGER DEFAULT 0,       -- Optimistic locking
    UNIQUE(show_id, seat_id)
);

-- Bookings
CREATE TABLE bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id),
    show_id INTEGER REFERENCES shows(id),
    total_amount DECIMAL(10,2),
    status VARCHAR(20) DEFAULT 'pending',  -- 'pending' | 'confirmed' | 'failed' | 'cancelled'
    payment_id VARCHAR(255),
    booked_at TIMESTAMP DEFAULT NOW(),
    expires_at TIMESTAMP              -- Auto-cancel if not paid
);

-- Booking Seats (many-to-many: booking ↔ seats)
CREATE TABLE booking_seats (
    id SERIAL PRIMARY KEY,
    booking_id UUID REFERENCES bookings(id),
    show_seat_id INTEGER REFERENCES show_seats(id),
    price DECIMAL(10,2)
);

-- Payments
CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID REFERENCES bookings(id),
    amount DECIMAL(10,2),
    status VARCHAR(20) DEFAULT 'pending',  -- 'pending' | 'success' | 'failed' | 'refunded'
    payment_method VARCHAR(50),
    idempotency_key VARCHAR(255) UNIQUE,   -- Prevent duplicate payments
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_shows_movie_id ON shows(movie_id);
CREATE INDEX idx_shows_screen_id ON shows(screen_id);
CREATE INDEX idx_show_seats_show_id ON show_seats(show_id);
CREATE INDEX idx_show_seats_status ON show_seats(status);
CREATE INDEX idx_bookings_user_id ON bookings(user_id);
CREATE INDEX idx_bookings_status ON bookings(status);
CREATE INDEX idx_movies_is_active ON movies(is_active);
CREATE INDEX idx_shows_show_time ON shows(show_time);
```

#### 1.3 Start HLD Document
Create `docs/hld/README.md` with:
- System overview & goals
- Architecture diagram (draw on [Excalidraw](https://excalidraw.com))
- Component list (Frontend, API Server, DB, Cache, Queue)
- Data flow for key operations (browse → select → lock → pay → confirm)

### 📦 Deliverables
- [ ] Project repo initialized with folder structure
- [ ] `docker-compose.yml` with PostgreSQL + Redis
- [ ] Database schema SQL file (`server/src/config/schema.sql`)
- [ ] HLD document started (`docs/hld/README.md`)

### 🆓 Free Resources
- [Neon.tech](https://neon.tech) — Free PostgreSQL (0.5GB)
- [Upstash](https://upstash.com) — Free Redis (10K commands/day)
- [Docker Desktop](https://docker.com) — Local PostgreSQL + Redis
- [Excalidraw](https://excalidraw.com) — Free architecture diagrams

---

## 📌 Section 2 — Backend Foundation + Auth APIs

**📅 Maps to: Day 4 + Day 5** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 4** | 2 hrs | Register + Login APIs, JWT generation, bcrypt hashing, input validation |
| **Day 5** | 2 hrs | Auth middleware (`verifyToken`, `authorize`), RBAC, profile API, refresh tokens |

### Goals
- [ ] Set up Express server with proper middleware
- [ ] Implement JWT-based authentication
- [ ] Create User registration & login APIs
- [ ] Set up error handling middleware

### Tasks

#### 2.1 Express Server Setup
```bash
cd server
npm init -y
npm install express pg sequelize dotenv cors helmet morgan
npm install jsonwebtoken bcryptjs express-validator
npm install -D nodemon
```

#### 2.2 APIs to Build

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/api/auth/register` | User signup | ❌ |
| POST | `/api/auth/login` | User login → returns JWT | ❌ |
| GET | `/api/auth/me` | Get current user profile | ✅ |
| PUT | `/api/auth/profile` | Update profile | ✅ |

#### 2.3 Middleware Stack
```
Request → CORS → Helmet → Morgan Logger → Rate Limiter → JSON Parser → Routes → Error Handler
```

#### 2.4 JWT Auth Middleware
- Access token (15 min expiry)
- Refresh token (7 day expiry, stored in httpOnly cookie)
- Role-based middleware: `authorize('admin')`, `authorize('user')`

### 📦 Deliverables
- [ ] Working Express server on port 5000
- [ ] Auth APIs with JWT (register, login, profile)
- [ ] Auth middleware (`verifyToken`, `authorize`)
- [ ] Global error handling middleware
- [ ] Input validation using express-validator
- [ ] Environment config (`.env.example`)

### 🆓 Free Resources
- [jwt.io](https://jwt.io) — Debug JWT tokens
- [Postman](https://postman.com) — Free API testing

---

## 📌 Section 3 — Core APIs: Movies, Venues, Shows

**📅 Maps to: Day 6 + Day 7** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 6** | 2 hrs | Movie CRUD APIs (admin), pagination, filtering, search |
| **Day 7** | 2 hrs | Venue/Screen/Show APIs, seat availability API, seed data |

### Goals
- [ ] CRUD APIs for Movies (admin)
- [ ] CRUD APIs for Venues, Screens, Seats (admin)
- [ ] Show management APIs
- [ ] Seat availability API
- [ ] Pagination, filtering, search

### Tasks

#### 3.1 APIs to Build

**Movies**
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/api/movies` | List movies (paginated, filterable) | ❌ |
| GET | `/api/movies/:id` | Movie details | ❌ |
| POST | `/api/movies` | Add movie | 🔒 Admin |
| PUT | `/api/movies/:id` | Update movie | 🔒 Admin |
| DELETE | `/api/movies/:id` | Soft delete movie | 🔒 Admin |

**Venues**
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/api/cities` | List cities | ❌ |
| GET | `/api/venues?city_id=1` | Venues in a city | ❌ |
| GET | `/api/venues/:id/screens` | Screens in a venue | ❌ |
| POST | `/api/venues` | Add venue | 🔒 Admin |

**Shows**
| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| GET | `/api/movies/:id/shows?city_id=1&date=2026-09-25` | Shows for a movie | ❌ |
| GET | `/api/shows/:id/seats` | Seat map with availability | ❌ |
| POST | `/api/shows` | Create show | 🔒 Admin |

#### 3.2 Query Features
- **Pagination**: `?page=1&limit=10` (cursor-based for large datasets)
- **Filtering**: `?genre=action&language=english&city_id=1`
- **Search**: `?search=avengers` (full-text search on title)
- **Sorting**: `?sort=release_date&order=desc`

### 📦 Deliverables
- [ ] All CRUD APIs for movies, venues, screens, shows
- [ ] Seat availability API with seat map structure
- [ ] Pagination + filtering + search
- [ ] Admin role protection on write endpoints
- [ ] Seed data script for testing

---

## 📌 Section 4 — Seat Locking + Booking Flow (Core Concurrency)

**📅 Maps to: Day 8 + Day 9 + Day 10** (2 hours each) ⭐ **Most Critical**

| Session | Time | Focus |
|---------|------|-------|
| **Day 8** | 2 hrs | Redis SETNX seat locking, DB optimistic locking, lock/release APIs |
| **Day 9** | 2 hrs | Booking creation, state machine (pending→confirmed→failed), booking history |
| **Day 10** | 2 hrs | Payment simulation, idempotency keys, auto-expiry logic |

### Goals
- [ ] Implement seat locking mechanism (Redis + DB)
- [ ] Booking creation with seat reservation
- [ ] Payment simulation flow
- [ ] Auto-expiry of locked seats (TTL)
- [ ] Handle race conditions

### Tasks

#### 4.1 Seat Locking Flow
```
User selects seats → API locks seats (Redis SET with TTL + DB update)
  → If already locked → return 409 Conflict
  → If available → lock for 5 minutes
  → Create pending booking
  → User completes payment within 5 mins
  → On payment success → confirm booking, mark seats as 'booked'
  → On timeout/failure → release locks, cancel booking
```

#### 4.2 APIs to Build

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/api/bookings/lock-seats` | Lock selected seats (5 min TTL) | ✅ |
| POST | `/api/bookings/confirm` | Confirm booking after payment | ✅ |
| POST | `/api/bookings/cancel/:id` | Cancel a booking | ✅ |
| GET | `/api/bookings/my-bookings` | User's booking history | ✅ |
| GET | `/api/bookings/:id` | Booking details with seats | ✅ |

#### 4.3 Concurrency Handling
```javascript
// Approach 1: Redis Distributed Lock (Primary)
// Use SETNX with TTL for each seat
// Key: `seat_lock:{show_id}:{seat_id}` → Value: `{user_id}` → TTL: 300s

// Approach 2: Database Optimistic Locking (Fallback)
// Use version column in show_seats table
// UPDATE show_seats SET status='locked', version=version+1
// WHERE id=? AND version=? AND status='available'
```

#### 4.4 Booking State Machine
```
                    ┌──────────┐
                    │  PENDING  │ ← Seats locked, awaiting payment
                    └─────┬────┘
                          │
              ┌───────────┼───────────┐
              ▼                       ▼
        ┌──────────┐           ┌──────────┐
        │CONFIRMED │           │  FAILED  │ ← Payment failed / timeout
        └──────────┘           └─────┬────┘
              │                      │
              ▼                      ▼
        ┌──────────┐           Seats released
        │CANCELLED │           back to available
        └──────────┘
```

### 📦 Deliverables
- [ ] Redis-based seat locking with 5-min TTL
- [ ] Optimistic locking on DB as fallback
- [ ] Complete booking flow (lock → pay → confirm/fail)
- [ ] Auto-expiry job for stale locks
- [ ] Race condition handling (concurrent seat selection)
- [ ] Booking history API

### 🆓 Free Resources
- [Redis Commands](https://redis.io/commands/) — SETNX, TTL, DEL
- [Upstash Console](https://console.upstash.com) — Monitor Redis keys

---

## 📌 Section 5 — Caching with Redis + Performance Optimization

**📅 Maps to: Day 11 + Day 12** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 11** | 2 hrs | Cache-aside pattern for movies/shows/seats, Redis `SETEX` with TTL |
| **Day 12** | 2 hrs | Cache invalidation on writes, compound indexes, connection pooling, EXPLAIN ANALYZE |

### Goals
- [ ] Cache frequently accessed data in Redis
- [ ] Implement cache invalidation strategies
- [ ] Add database indexing
- [ ] Connection pooling

### Tasks

#### 5.1 What to Cache

| Data | Cache Key Pattern | TTL | Invalidation |
|------|------------------|-----|--------------|
| Movie list | `movies:list:{city}:{page}` | 5 min | On movie add/update |
| Movie details | `movie:{id}` | 10 min | On update |
| Shows for movie | `shows:{movie_id}:{city}:{date}` | 2 min | On show add |
| Seat availability | `seats:{show_id}` | 30 sec | On lock/book/release |
| City list | `cities:all` | 1 hour | On city add |

#### 5.2 Cache Strategy
```javascript
// Cache-Aside (Lazy Loading) Pattern
async function getMovieById(id) {
    const cacheKey = `movie:${id}`;
    
    // 1. Check cache
    const cached = await redis.get(cacheKey);
    if (cached) return JSON.parse(cached);
    
    // 2. Cache miss → query DB
    const movie = await Movie.findByPk(id);
    
    // 3. Store in cache with TTL
    await redis.setex(cacheKey, 600, JSON.stringify(movie));
    
    return movie;
}
```

#### 5.3 Database Optimizations
- Add compound indexes for frequent queries
- Connection pooling with `pg-pool` (min: 5, max: 20)
- Query optimization — avoid N+1 queries with eager loading
- EXPLAIN ANALYZE on slow queries

### 📦 Deliverables
- [ ] Redis caching layer for all read-heavy endpoints
- [ ] Cache invalidation on writes
- [ ] Database indexes verified and optimized
- [ ] Connection pooling configured
- [ ] Response time improvement measured (before/after)

---

## 📌 Section 6 — Real-time Seat Updates + Message Queues + Background Jobs

**📅 Maps to: Day 13 + Day 14 + Day 15** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 13** | 2 hrs | Socket.IO server setup, room-based events, real-time seat updates |
| **Day 14** | 2 hrs | BullMQ queue definitions, workers, email confirmation job |
| **Day 15** | 2 hrs | Repeatable cron jobs (cleanup), dead letter queue, admin retry API |

### Goals
- [ ] WebSocket integration for live seat updates
- [ ] BullMQ message queue for async job processing
- [ ] Email notification job (simulated)
- [ ] Booking expiry cleanup job
- [ ] Understand message queue architecture deeply

### Tasks

#### 6.1 WebSocket — Real-time Seat Updates
```javascript
// When a user locks/books/releases a seat:
// 1. Update DB + Redis
// 2. Emit event to all users viewing that show's seat map

io.to(`show:${showId}`).emit('seat-update', {
    seatId: seat.id,
    status: 'locked',  // or 'booked', 'available'
    updatedAt: new Date()
});
```

#### 6.2 Message Queue Architecture (BullMQ)

BullMQ is a Redis-based message queue. It decouples slow/unreliable tasks from the API request cycle.

```
┌──────────────┐         ┌───────────────────┐         ┌────────────────┐
│  Express API │──push──▶│   Redis (BullMQ)  │──pull──▶│  Worker Process│
│  (Producer)  │         │   Message Queue   │         │  (Consumer)    │
└──────────────┘         │                   │         └───────┬────────┘
                         │  Queues:          │                 │
                         │  • booking-queue  │         ┌───────▼────────┐
                         │  • email-queue    │         │  Process Job   │
                         │  • cleanup-queue  │         │  (send email,  │
                         └───────────────────┘         │   update DB)   │
                                  │                    └───────┬────────┘
                                  │                            │
                         ┌────────▼────────┐          On Failure (3x)
                         │  Dead Letter Q  │◀──────────────────┘
                         │  (failed jobs)  │
                         └─────────────────┘
```

#### 6.3 Queue Definitions & Workers

```javascript
// server/src/queues/bookingQueue.js — PRODUCER
import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const bookingQueue = new Queue('booking-queue', {
    connection: redisConnection,
    defaultJobOptions: {
        attempts: 3,                          // Retry 3 times
        backoff: { type: 'exponential', delay: 2000 }, // 2s, 4s, 8s
        removeOnComplete: { count: 1000 },    // Keep last 1000 completed
        removeOnFail: { count: 5000 },        // Keep last 5000 failed
    }
});

// Add job from API controller
await bookingQueue.add('send-confirmation', {
    bookingId: booking.id,
    userEmail: user.email,
    movieTitle: movie.title,
    showTime: show.show_time,
    seats: selectedSeats
});
```

```javascript
// server/src/jobs/bookingWorker.js — CONSUMER
import { Worker } from 'bullmq';
import { redisConnection } from '../config/redis.js';

const bookingWorker = new Worker('booking-queue', async (job) => {
    switch (job.name) {
        case 'send-confirmation':
            // Simulate sending email (use Nodemailer + Mailtrap in prod)
            console.log(`📧 Sending confirmation to ${job.data.userEmail}`);
            console.log(`   Movie: ${job.data.movieTitle}`);
            console.log(`   Seats: ${job.data.seats.join(', ')}`);
            break;
        case 'send-cancellation':
            console.log(`❌ Sending cancellation to ${job.data.userEmail}`);
            break;
    }
}, {
    connection: redisConnection,
    concurrency: 5,  // Process 5 jobs simultaneously
});

// Event listeners
bookingWorker.on('completed', (job) => {
    console.log(`✅ Job ${job.id} completed`);
});
bookingWorker.on('failed', (job, err) => {
    console.log(`❌ Job ${job.id} failed: ${err.message}`);
});
```

#### 6.4 All Background Jobs

| Queue | Job Name | Trigger | Action |
|-------|----------|---------|--------|
| `booking-queue` | `send-confirmation` | Booking confirmed | Send confirmation email |
| `booking-queue` | `send-cancellation` | Booking cancelled | Send cancellation email |
| `cleanup-queue` | `expire-stale-locks` | Cron (every 1 min) | Release seats locked > 5 min |
| `cleanup-queue` | `expire-pending-bookings` | Cron (every 2 min) | Cancel unpaid bookings, release seats |
| `report-queue` | `daily-report` | Cron (daily 2 AM) | Generate booking stats |

#### 6.5 Cron Jobs (Repeatable Jobs)
```javascript
// Scheduled cleanup — runs every minute
await cleanupQueue.add('expire-stale-locks', {}, {
    repeat: { pattern: '* * * * *' }  // Every minute
});

await cleanupQueue.add('expire-pending-bookings', {}, {
    repeat: { pattern: '*/2 * * * *' }  // Every 2 minutes
});
```

#### 6.6 Dead Letter Queue
- Failed jobs retry 3 times with exponential backoff (2s → 4s → 8s)
- After 3 failures → job stays in failed state (acts as DLQ)
- Admin API endpoints:
  - `GET /api/admin/jobs/failed` — View failed jobs
  - `POST /api/admin/jobs/:id/retry` — Retry a specific failed job
  - `DELETE /api/admin/jobs/:id` — Remove a failed job

### 📦 Deliverables
- [ ] Socket.IO server integrated with Express
- [ ] Real-time seat map updates on lock/book/release
- [ ] BullMQ queue definitions (producer side)
- [ ] BullMQ workers (consumer side) — separate process
- [ ] Booking confirmation & cancellation email jobs
- [ ] Cron-based stale lock & pending booking cleanup
- [ ] Dead letter queue with admin retry API
- [ ] Worker dashboard (BullMQ Board) at `/admin/queues`

### 🆓 Free Resources
- [Socket.IO Docs](https://socket.io/docs/v4/)
- [BullMQ Guide](https://docs.bullmq.io/)
- [BullMQ Board](https://github.com/felixmosh/bull-board) — Visual queue dashboard
- [Mailtrap](https://mailtrap.io) — Free email testing (optional)

---

## 📌 Section 7 — Nginx (API Gateway + Load Balancer) + Security + Fault Tolerance

**📅 Maps to: Day 16 + Day 17 + Day 18 + Day 19** (2 hours each) ⭐ **Infrastructure Week**

| Session | Time | Focus |
|---------|------|-------|
| **Day 16** | 2 hrs | Nginx config — reverse proxy, request routing, gzip, rate limiting zones |
| **Day 17** | 2 hrs | Docker multi-instance (3×Express), Nginx upstream, PM2 cluster mode |
| **Day 18** | 2 hrs | Helmet, CORS, input sanitization, 2-layer rate limiting (Nginx + Express) |
| **Day 19** | 2 hrs | Circuit breaker (opossum), health checks per instance, idempotency |

### Goals
- [ ] Set up Nginx as API Gateway + Reverse Proxy
- [ ] Configure Nginx as Load Balancer (round-robin across Express instances)
- [ ] Run multiple Express instances with PM2 cluster mode
- [ ] Rate limiting on APIs
- [ ] Input sanitization & security hardening
- [ ] Idempotency for payments
- [ ] Circuit breaker pattern
- [ ] Health check endpoints

### Tasks

#### 7.1 Nginx as API Gateway + Load Balancer

**Architecture:**
```
                    ┌─────────────────────────────────────────────────┐
                    │                   NGINX                        │
                    │          (API Gateway + Load Balancer)          │
                    │                                                 │
    Client ────────▶│  /              → React Static Files (or CDN)  │
    Request         │  /api/*         → Upstream: Express Servers    │
                    │  /socket.io/*   → Upstream: WebSocket Server   │
                    │  /api-docs      → Upstream: Swagger UI         │
                    │                                                 │
                    │  Features:                                      │
                    │  • SSL Termination (HTTPS)                      │
                    │  • Rate Limiting (limit_req_zone)               │
                    │  • Gzip Compression                             │
                    │  • Request Size Limiting                        │
                    │  • Static File Caching                          │
                    └──────────────┬──────────────────────────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │    Upstream: express_servers  │
                    │    (Round-Robin Load Balance) │
                    │                               │
                    │   ┌──────────┐  ┌──────────┐ │
                    │   │ Express  │  │ Express  │ │
                    │   │ :5001    │  │ :5002    │ │
                    │   └──────────┘  └──────────┘ │
                    │   ┌──────────┐               │
                    │   │ Express  │               │
                    │   │ :5003    │               │
                    │   └──────────┘               │
                    └──────────────────────────────┘
```

#### 7.2 Nginx Configuration Files

```nginx
# nginx/nginx.conf — Main Nginx config

worker_processes auto;
events {
    worker_connections 1024;
}

http {
    # ── Rate Limiting Zones ──
    limit_req_zone $binary_remote_addr zone=general:10m rate=30r/s;
    limit_req_zone $binary_remote_addr zone=auth:10m rate=5r/m;
    limit_req_zone $binary_remote_addr zone=booking:10m rate=10r/m;

    # ── Gzip Compression ──
    gzip on;
    gzip_types text/plain application/json application/javascript text/css;
    gzip_min_length 1000;

    # ── Request Size Limit ──
    client_max_body_size 10M;

    # ── Upstream: Load Balancer (Round-Robin) ──
    upstream express_servers {
        least_conn;                    # Least connections algorithm
        server express-app-1:5000;
        server express-app-2:5000;
        server express-app-3:5000;
    }

    # ── Upstream: WebSocket ──
    upstream websocket_servers {
        ip_hash;                       # Sticky sessions for WebSocket
        server express-app-1:5000;
        server express-app-2:5000;
        server express-app-3:5000;
    }

    server {
        listen 80;
        server_name localhost;

        # ── API Routes → Express (Load Balanced) ──
        location /api/ {
            limit_req zone=general burst=20 nodelay;
            proxy_pass http://express_servers;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Request-ID $request_id;  # Correlation ID
        }

        # ── Auth Routes → Stricter Rate Limit ──
        location /api/auth/ {
            limit_req zone=auth burst=3 nodelay;
            proxy_pass http://express_servers;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
        }

        # ── Booking Routes → Strictest Rate Limit ──
        location /api/bookings/ {
            limit_req zone=booking burst=5 nodelay;
            proxy_pass http://express_servers;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
        }

        # ── WebSocket → Sticky Sessions ──
        location /socket.io/ {
            proxy_pass http://websocket_servers;
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
            proxy_set_header Host $host;
        }

        # ── React Frontend (Static Files) ──
        location / {
            root /usr/share/nginx/html;
            try_files $uri $uri/ /index.html;
        }

        # ── Health Check for Nginx itself ──
        location /nginx-health {
            access_log off;
            return 200 'healthy';
        }
    }
}
```

#### 7.3 Docker Compose — Full Infrastructure

```yaml
# docker-compose.yml — Runs EVERYTHING locally
version: '3.8'

services:
  # ── Nginx: API Gateway + Load Balancer ──
  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./client/dist:/usr/share/nginx/html:ro  # Built React app
    depends_on:
      - express-app-1
      - express-app-2
      - express-app-3
    restart: unless-stopped

  # ── Express Server Instance 1 ──
  express-app-1:
    build: ./server
    environment:
      - NODE_ENV=production
      - PORT=5000
      - INSTANCE_ID=server-1
      - DATABASE_URL=postgresql://user:YOUR_DB_PASSWORD@postgres:5432/ticketdb
      - REDIS_URL=redis://redis:6379
    depends_on:
      - postgres
      - redis
    restart: unless-stopped

  # ── Express Server Instance 2 ──
  express-app-2:
    build: ./server
    environment:
      - NODE_ENV=production
      - PORT=5000
      - INSTANCE_ID=server-2
      - DATABASE_URL=postgresql://user:YOUR_DB_PASSWORD@postgres:5432/ticketdb
      - REDIS_URL=redis://redis:6379
    depends_on:
      - postgres
      - redis
    restart: unless-stopped

  # ── Express Server Instance 3 ──
  express-app-3:
    build: ./server
    environment:
      - NODE_ENV=production
      - PORT=5000
      - INSTANCE_ID=server-3
      - DATABASE_URL=postgresql://user:YOUR_DB_PASSWORD@postgres:5432/ticketdb
      - REDIS_URL=redis://redis:6379
    depends_on:
      - postgres
      - redis
    restart: unless-stopped

  # ── BullMQ Worker (separate process) ──
  worker:
    build: ./server
    command: node src/jobs/worker.js
    environment:
      - DATABASE_URL=postgresql://user:YOUR_DB_PASSWORD@postgres:5432/ticketdb
      - REDIS_URL=redis://redis:6379
    depends_on:
      - postgres
      - redis
    restart: unless-stopped

  # ── PostgreSQL Database ──
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: ticketdb
      POSTGRES_USER: user
      POSTGRES_PASSWORD: YOUR_DB_PASSWORD
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./server/src/config/schema.sql:/docker-entrypoint-initdb.d/schema.sql
    ports:
      - "5432:5432"
    restart: unless-stopped

  # ── Redis (Cache + Queue + Seat Locks) ──
  redis:
    image: redis:7-alpine
    command: redis-server --maxmemory 100mb --maxmemory-policy allkeys-lru
    volumes:
      - redisdata:/data
    ports:
      - "6379:6379"
    restart: unless-stopped

volumes:
  pgdata:
  redisdata:
```

#### 7.4 PM2 Cluster Mode (Alternative to Docker multi-instance)
```javascript
// server/ecosystem.config.js — For local dev without Docker
module.exports = {
    apps: [{
        name: 'ticket-api',
        script: 'src/app.js',
        instances: 3,              // Run 3 instances
        exec_mode: 'cluster',      // Cluster mode (load balanced)
        env: {
            NODE_ENV: 'development',
            PORT: 5000
        }
    }, {
        name: 'ticket-worker',
        script: 'src/jobs/worker.js',
        instances: 1,              // Single worker process
        env: {
            NODE_ENV: 'development'
        }
    }]
};

// Run with: npx pm2 start ecosystem.config.js
// Monitor:  npx pm2 monit
// Logs:     npx pm2 logs
```

#### 7.5 Security Hardening

| Feature | Package | Config |
|---------|---------|--------|
| Rate Limiting (app-level) | `express-rate-limit` | 100 req/15 min (general), 5 req/min (booking) |
| Rate Limiting (infra-level) | Nginx `limit_req_zone` | Layered defense at gateway |
| Helmet | `helmet` | Security headers (XSS, CSRF, etc.) |
| CORS | `cors` | Whitelist frontend origin |
| Input Sanitization | `express-validator` + `xss-clean` | Prevent XSS/SQLi |
| Password Hashing | `bcryptjs` | 12 salt rounds |

> **Note:** Rate limiting is applied at TWO layers — Nginx (gateway) AND Express (application). This is defense-in-depth.

#### 7.6 Idempotency for Payments
```javascript
// Client generates idempotency key (UUID) before payment
// Server stores it in payments table (UNIQUE constraint)
// If same key is sent again → return existing result, don't charge twice

POST /api/payments
{
    "booking_id": "uuid",
    "amount": 500,
    "idempotency_key": "client-generated-uuid"  // ← Prevents double charge
}
```

#### 7.7 Circuit Breaker (for external services)
```javascript
// Using 'opossum' package (free, production-ready)
import CircuitBreaker from 'opossum';

const paymentBreaker = new CircuitBreaker(callPaymentGateway, {
    timeout: 5000,        // 5 second timeout per request
    errorThresholdPercentage: 50,  // Open if 50% requests fail
    resetTimeout: 30000,  // Try again after 30 seconds
});

paymentBreaker.on('open', () => logger.warn('Circuit OPEN — payment gateway down'));
paymentBreaker.on('halfOpen', () => logger.info('Circuit HALF-OPEN — testing...'));
paymentBreaker.on('close', () => logger.info('Circuit CLOSED — recovered'));

// Usage: paymentBreaker.fire(paymentData)
```

#### 7.8 Health Checks
```
GET /health          → { status: 'ok', uptime: 12345, instance: 'server-1' }
GET /health/ready    → Check DB + Redis connectivity
GET /health/live     → Simple liveness probe
```

### 📦 Deliverables
- [ ] Nginx config as API Gateway (routes `/api`, `/socket.io`, `/`)
- [ ] Nginx load balancing across 3 Express instances
- [ ] `docker-compose.yml` running full stack (Nginx + 3×Express + Worker + PG + Redis)
- [ ] PM2 cluster mode as alternative for local dev
- [ ] Rate limiting at both Nginx and Express layers
- [ ] Security middleware stack (Helmet, CORS, sanitization)
- [ ] Idempotency key support for payments
- [ ] Circuit breaker with opossum
- [ ] Health check endpoints (per instance)
- [ ] Input validation on all endpoints

### 🆓 Free Resources
- [Nginx Docs](https://nginx.org/en/docs/) — Official documentation
- [Nginx Load Balancing](https://nginx.org/en/docs/http/load_balancing.html)
- [PM2 Docs](https://pm2.keymetrics.io/docs/) — Process manager
- [Opossum Circuit Breaker](https://github.com/nodeshift/opossum)

---

## 📌 Section 8 — Logging, Monitoring + API Documentation

**📅 Maps to: Day 20** (2 hours)

| Session | Time | Focus |
|---------|------|-------|
| **Day 20** | 2 hrs | Winston logger, correlation IDs, request duration, Swagger UI at `/api-docs` |

### Goals
- [ ] Structured logging with Winston
- [ ] Request/Response logging middleware
- [ ] Swagger API documentation
- [ ] Error tracking

### Tasks

#### 8.1 Structured Logging (Winston)
```javascript
// Log format: JSON with correlation ID
{
    "timestamp": "2026-09-29T10:30:00Z",
    "level": "info",
    "message": "Booking created",
    "correlationId": "req-uuid-123",
    "userId": "user-uuid",
    "bookingId": "booking-uuid",
    "service": "booking-service"
}
```

#### 8.2 Log Levels

| Level | When |
|-------|------|
| `error` | Unhandled errors, payment failures |
| `warn` | Rate limit hit, seat lock conflict |
| `info` | Booking created, user login |
| `debug` | Cache hit/miss, query timing |

#### 8.3 Swagger API Docs
- Auto-generate from JSDoc comments using `swagger-jsdoc`
- Serve at `/api-docs`
- Group by: Auth, Movies, Shows, Bookings, Payments, Admin

#### 8.4 Request Tracing
- Generate `X-Request-Id` (correlation ID) for each request
- Pass through all service calls and log entries
- Log request duration for performance monitoring

### 📦 Deliverables
- [ ] Winston logger with file + console transports
- [ ] Request/response logging middleware
- [ ] Swagger UI at `/api-docs`
- [ ] Correlation ID middleware
- [ ] Request duration tracking

### 🆓 Free Resources
- [Winston Docs](https://github.com/winstonjs/winston)
- [Swagger Editor](https://editor.swagger.io/)

---

## 📌 Section 9 — React Frontend

**📅 Maps to: Day 21 + Day 22 + Day 23 + Day 24** (2 hours each)

| Session | Time | Focus |
|---------|------|-------|
| **Day 21** | 2 hrs | Vite + React setup, home page with movie listing, search bar, filters |
| **Day 22** | 2 hrs | Movie detail page, show selection by date/venue |
| **Day 23** | 2 hrs | Interactive seat map component, WebSocket integration, countdown timer |
| **Day 24** | 2 hrs | Login/register pages, booking history, admin dashboard |

### Goals
- [ ] Build React frontend with modern UI
- [ ] Movie listing & search page
- [ ] Show selection & seat map UI
- [ ] Booking flow (select → lock → pay → confirm)
- [ ] User dashboard with booking history

### Tasks

#### 9.1 Setup
```bash
cd client
npx -y create-vite@latest ./ -- --template react
npm install axios react-router-dom socket.io-client
npm install react-hot-toast react-icons
```

#### 9.2 Pages to Build

| Page | Route | Features |
|------|-------|----------|
| Home | `/` | Movie carousel, search, filters |
| Movie Detail | `/movies/:id` | Info, shows by date/venue |
| Seat Selection | `/shows/:id/seats` | Interactive seat map (real-time) |
| Booking Summary | `/booking/summary` | Seat list, price, countdown timer |
| Payment | `/booking/payment` | Simulated payment form |
| Confirmation | `/booking/confirmation/:id` | Ticket with QR code |
| My Bookings | `/my-bookings` | Booking history list |
| Login/Register | `/login`, `/register` | Auth forms |
| Admin Dashboard | `/admin` | Movie/Show CRUD |

#### 9.3 Key UI Components
- **SeatMap** — Interactive grid with color-coded seats (available/locked/booked/selected)
- **CountdownTimer** — 5-min timer during booking (shows urgency)
- **MovieCard** — Poster, rating, genre tags
- **ShowTimeSelector** — Date picker + time slots

#### 9.4 Real-time Integration
- Connect Socket.IO on seat selection page
- Update seat map live when other users lock/book seats
- Show "X seats filling fast" indicator

### 📦 Deliverables
- [ ] All pages built with React Router
- [ ] Responsive design (mobile + desktop)
- [ ] Interactive seat map with WebSocket
- [ ] Countdown timer for booking
- [ ] Toast notifications
- [ ] Auth flow (login/register/logout)

---

## 📌 Section 10 — HLD + LLD Documentation + Final Polish

**📅 Maps to: Day 25** (2 hours) ⭐ **Most Important for Interviews**

| Session | Time | Focus |
|---------|------|-------|
| **Day 25** | 2 hrs | Finalize HLD (architecture diagram, trade-offs), LLD (class/sequence diagrams), deploy |

### Goals
- [ ] Complete HLD with architecture diagrams
- [ ] Complete LLD with class diagrams, API specs, DB design
- [ ] Deploy to free hosting
- [ ] Record demo video / screenshots
- [ ] Final README polish

### Tasks

#### 10.1 High-Level Design (HLD) — `docs/hld/README.md`

**Include:**
1. **Requirements**
   - Functional: Browse movies, select shows, book seats, payment, view history
   - Non-Functional: Low latency (<200ms), high availability, consistency for bookings, handle 10K concurrent users
   
2. **Architecture Diagram** (create on Excalidraw)
   ```
   ┌────────────┐         ┌─────────────────────────────────┐
   │   React    │         │            NGINX                │
   │  Frontend  │────────▶│   ┌─────────────────────────┐   │
   │  (Vercel/  │         │   │    API Gateway Layer     │   │
   │   CDN)     │◀────────│   │ • SSL Termination       │   │
   └────────────┘         │   │ • Rate Limiting          │   │
                          │   │ • Gzip Compression       │   │
                          │   │ • Request Routing        │   │
                          │   └─────────────────────────┘   │
                          │   ┌─────────────────────────┐   │
                          │   │  Load Balancer Layer     │   │
                          │   │  (Round-Robin/Least Conn)│   │
                          │   └────────┬────────────────┘   │
                          └────────────┼────────────────────┘
                                       │
                    ┌──────────────────┼──────────────────┐
                    │                  │                  │
              ┌─────▼─────┐     ┌─────▼─────┐     ┌─────▼─────┐
              │ Express   │     │ Express   │     │ Express   │
              │ Server 1  │     │ Server 2  │     │ Server 3  │
              │ :5001     │     │ :5002     │     │ :5003     │
              └─────┬─────┘     └─────┬─────┘     └─────┬─────┘
                    │                 │                   │
          ┌────────┼─────────────────┼───────────────────┼────────┐
          │        │                 │                   │        │
    ┌─────▼─────┐  │  ┌──────────────▼───────────┐  ┌───▼──────────────┐
    │   Redis   │  │  │      PostgreSQL          │  │  BullMQ Workers  │
    │           │  │  │                          │  │  (Separate Proc) │
    │ • Cache   │  │  │  ┌─────────┐ ┌────────┐  │  │                  │
    │ • Sessions│  │  │  │ Primary │ │  Read  │  │  │ • Email Queue    │
    │ • Seat    │  │  │  │ (Write) │ │Replica │  │  │ • Booking Queue  │
    │   Locks   │  │  │  └─────────┘ └────────┘  │  │ • Cleanup Cron   │
    │ • Queues  │  │  └──────────────────────────┘  │ • Dead Letter Q  │
    └───────────┘  │                                └──────────────────┘
                   │
            ┌──────▼──────┐
            │  Socket.IO  │
            │  (WebSocket │
            │   Server)   │
            └─────────────┘
   ```

3. **Capacity Estimation**
   - 100K daily users, 10K concurrent
   - 5000 bookings/day
   - Read:Write ratio = 100:1
   - Storage: ~10GB/year

4. **Component Design** — API Server, Auth Service, Booking Service, Payment Service, Notification Service, Cache Layer

5. **Data Flow Diagrams** — Booking flow, Seat locking flow, Payment flow

6. **Scaling Strategy**
   - Nginx load balancer distributing across N Express instances
   - Horizontal scaling of API servers (stateless — sessions in Redis)
   - PM2 cluster mode for multi-core utilization
   - Database read replicas for read-heavy queries
   - Redis cluster for caching + seat locks + session store
   - CDN for static assets (posters, images)
   - Database partitioning by city/date (future)
   - Message queue workers scaled independently

7. **API Gateway Responsibilities (Nginx)**
   - Request routing (`/api` → Express, `/` → React, `/socket.io` → WS)
   - SSL termination (HTTPS at gateway, HTTP internally)
   - Rate limiting (tiered: general, auth, booking)
   - Gzip compression
   - Request ID injection (correlation/tracing)
   - Static file serving & caching headers
   - WebSocket upgrade handling

8. **Trade-offs**
   - Consistency vs Availability for seat booking (choose CP)
   - SQL vs NoSQL (chose SQL for ACID transactions)
   - Push vs Pull for seat updates (chose Push via WebSocket)
   - Nginx vs dedicated API Gateway (Kong/AWS) — chose Nginx for simplicity
   - BullMQ vs RabbitMQ/Kafka — chose BullMQ (Redis-based, zero extra infra)

#### 10.2 Low-Level Design (LLD) — `docs/lld/README.md`

**Include:**
1. **Class Diagram** (UML)
   - User, Movie, Venue, Screen, Seat, Show, ShowSeat, Booking, Payment
   
2. **API Specification** — Full Swagger/OpenAPI spec for all endpoints

3. **Database Schema** — ER diagram + table definitions + indexes

4. **Sequence Diagrams** for:
   - User registration & login flow
   - Movie search & show listing
   - Seat selection & locking
   - Booking & payment flow
   - Booking cancellation & refund

5. **Design Patterns Used**
   - Repository Pattern (data access)
   - Service Layer Pattern (business logic)
   - Observer Pattern (WebSocket events)
   - State Machine (booking status)
   - Circuit Breaker (external services)
   - Cache-Aside Pattern (Redis caching)

6. **Concurrency Handling**
   - Redis SETNX for distributed locking
   - Optimistic locking with version column
   - Transaction isolation levels

7. **Error Handling Strategy**
   - Standardized error response format
   - HTTP status code mapping
   - Retry policies with exponential backoff

#### 10.3 Deployment
```bash
# Deploy backend to Render.com (free)
# Deploy frontend to Vercel (free)
# PostgreSQL on Neon.tech (free)
# Redis on Upstash (free)
```

#### 10.4 Final README Updates
- Add screenshots/GIFs of the app
- Architecture diagram embedded
- Setup instructions (local + cloud)
- API documentation link
- Tech stack badges
- Demo link

### 📦 Deliverables
- [ ] Complete HLD document with diagrams
- [ ] Complete LLD document with UML & sequence diagrams
- [ ] Deployed app (backend + frontend)
- [ ] Demo recording / screenshots
- [ ] Polished README with everything

### 🆓 Free Resources
- [Excalidraw](https://excalidraw.com) — Architecture diagrams
- [draw.io](https://draw.io) — UML, ER, Sequence diagrams
- [Mermaid Live](https://mermaid.live) — Diagrams as code
- [Render.com](https://render.com) — Free backend hosting
- [Vercel](https://vercel.com) — Free frontend hosting
- [Neon.tech](https://neon.tech) — Free PostgreSQL
- [Upstash](https://upstash.com) — Free Redis

---

## 📌 Section 11 — Apache Kafka (Redpanda) + Event-Driven Architecture

**📅 Maps to: Day 26 + Day 27** (2 hours each) ⭐ **Game-Changer for Interviews**

| Session | Time | Focus |
|---------|------|-------|
| **Day 26** | 2 hrs | Redpanda Docker setup, domain event topics, Kafka producer, event schema |
| **Day 27** | 2 hrs | Notification consumer, analytics consumer, fan-out pattern, refactor BullMQ |

### Goals
- [ ] Set up Redpanda (Kafka-compatible, lighter) via Docker
- [ ] Implement event-driven architecture with domain events
- [ ] Produce events from booking/payment services
- [ ] Consume events in dedicated consumer services
- [ ] Understand topics, partitions, consumer groups

### Tasks

#### 11.1 Why Kafka/Redpanda? (BullMQ vs Kafka)

```
BullMQ (Day 6)                          Kafka / Redpanda (Day 11)
─────────────                           ────────────────────────
• Task queue (job processing)           • Event streaming (event log)
• Jobs are CONSUMED and removed         • Events are RETAINED (replay possible)
• One consumer per job                  • Multiple consumer groups (fan-out)
• Best for: send email, cleanup         • Best for: booking-confirmed → 
                                            → analytics service
                                            → notification service  
                                            → search index update
                                            → audit log

BullMQ = "Do this task"                 Kafka = "This thing happened"
```

#### 11.2 Docker Setup (Redpanda — no JVM, lighter than Kafka)

```yaml
# Add to docker-compose.yml
  redpanda:
    image: redpandadata/redpanda:latest
    container_name: ticket-redpanda
    command:
      - redpanda start
      - --smp 1
      - --memory 512M
      - --overprovisioned
      - --kafka-addr PLAINTEXT://0.0.0.0:9092
      - --advertise-kafka-addr PLAINTEXT://redpanda:9092
    ports:
      - "9092:9092"     # Kafka API
      - "8082:8082"     # Schema Registry
    volumes:
      - redpandadata:/var/lib/redpanda/data

  redpanda-console:
    image: redpandadata/console:latest
    container_name: ticket-redpanda-console
    ports:
      - "8484:8080"     # UI Dashboard
    environment:
      KAFKA_BROKERS: redpanda:9092
    depends_on:
      - redpanda
```

#### 11.3 Domain Events (Topics)

| Topic | Event | Published When | Consumers |
|-------|-------|---------------|----------|
| `booking-events` | `booking.created` | Seats locked, booking pending | Analytics, Audit |
| `booking-events` | `booking.confirmed` | Payment successful | Email, Search Update, Audit |
| `booking-events` | `booking.cancelled` | User cancels or timeout | Email, Seat Release, Audit |
| `booking-events` | `booking.failed` | Payment failed | Email, Seat Release, Audit |
| `payment-events` | `payment.completed` | Payment gateway success | Booking Confirmation |
| `payment-events` | `payment.failed` | Payment gateway failure | Booking Failure Handler |
| `seat-events` | `seat.locked` | User selects seats | Real-time UI (WebSocket bridge) |
| `seat-events` | `seat.released` | Lock expired or cancelled | Real-time UI, Cache Invalidation |
| `movie-events` | `movie.created` | Admin adds movie | Search Index, Cache Invalidation |
| `movie-events` | `movie.updated` | Admin edits movie | Search Index, Cache Invalidation |

#### 11.4 Producer Implementation

```javascript
// server/src/events/kafkaProducer.js
import { Kafka } from 'kafkajs';

const kafka = new Kafka({
  clientId: 'ticket-booking-api',
  brokers: [process.env.KAFKA_BROKER || 'localhost:9092'],
});

const producer = kafka.producer();

export const publishEvent = async (topic, event) => {
  await producer.send({
    topic,
    messages: [{
      key: event.entityId,                    // Partition by entity ID
      value: JSON.stringify({
        eventType: event.type,                // 'booking.confirmed'
        data: event.data,                     // { bookingId, userId, seats, ... }
        metadata: {
          timestamp: new Date().toISOString(),
          source: 'booking-service',
          correlationId: event.correlationId,  // Request tracing
          version: 1,                         // Event schema version
        },
      }),
    }],
  });
};

// Usage in booking controller:
await publishEvent('booking-events', {
  type: 'booking.confirmed',
  entityId: booking.id,
  correlationId: req.headers['x-request-id'],
  data: { bookingId: booking.id, userId, showId, seats, totalAmount },
});
```

#### 11.5 Consumer Implementation

```javascript
// server/src/events/consumers/notificationConsumer.js
import { Kafka } from 'kafkajs';

const kafka = new Kafka({ clientId: 'notification-service', brokers: ['localhost:9092'] });
const consumer = kafka.consumer({ groupId: 'notification-group' });

export const startNotificationConsumer = async () => {
  await consumer.connect();
  await consumer.subscribe({ topics: ['booking-events'], fromBeginning: false });

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      const event = JSON.parse(message.value.toString());
      
      switch (event.eventType) {
        case 'booking.confirmed':
          console.log(`📧 Sending confirmation email for booking ${event.data.bookingId}`);
          // In production: use Nodemailer + Mailtrap
          break;
        case 'booking.cancelled':
          console.log(`📧 Sending cancellation email for booking ${event.data.bookingId}`);
          break;
      }
    },
  });
};
```

```javascript
// server/src/events/consumers/analyticsConsumer.js
// SAME topic, DIFFERENT consumer group → each gets ALL events (fan-out pattern)
const consumer = kafka.consumer({ groupId: 'analytics-group' });
// Writes to Cassandra analytics tables (Day 13)
```

#### 11.6 Event Flow Architecture

```
  API Server (Express)
       │
       │ publishEvent()
       ▼
  ┌──────────────────┐
  │   Redpanda/Kafka │
  │                  │
  │  Topics:         │
  │  ├─ booking-events ──┬──▶ notification-group (Email Service)
  │  │                   ├──▶ analytics-group (Cassandra Writer)
  │  │                   ├──▶ search-group (Elasticsearch Sync)
  │  │                   └──▶ audit-group (Audit Logger)
  │  ├─ payment-events ──┬──▶ booking-group (Confirm/Fail Handler)
  │  ├─ seat-events ─────┬──▶ websocket-group (Live Seat Updates)
  │  └─ movie-events ────┬──▶ search-group (Index Update)
  │                      └──▶ cache-group (Cache Invalidation)
  └──────────────────┘
```

### 📦 Deliverables
- [ ] Redpanda running in Docker with console UI
- [ ] Kafka producer utility (`publishEvent`)
- [ ] 4+ domain event topics defined
- [ ] Notification consumer (email on booking confirm/cancel)
- [ ] Analytics consumer (logs events for Day 13 Cassandra)
- [ ] Refactor Day 6 BullMQ email jobs → Kafka consumers
- [ ] Event schema with versioning and correlation IDs

### 🆓 Free Resources
- [Redpanda Docs](https://docs.redpanda.com/) — Kafka-compatible, simpler
- [KafkaJS](https://kafka.js.org/) — Node.js Kafka client
- [Redpanda Console](http://localhost:8484) — Visual topic/message browser

---

## 📌 Section 12 — Elasticsearch + Full-Text Search

**📅 Maps to: Day 28** (2 hours)

| Session | Time | Focus |
|---------|------|-------|
| **Day 28** | 2 hrs | ES + Kibana Docker, movie index mapping, search API, autocomplete, Kafka→ES sync |

### Goals
- [ ] Set up Elasticsearch via Docker
- [ ] Index movies with full-text search capabilities
- [ ] Build search API with autocomplete, filters, fuzzy matching
- [ ] Kafka consumer to auto-sync PostgreSQL → Elasticsearch

### Tasks

#### 12.1 Docker Setup

```yaml
# Add to docker-compose.yml
  elasticsearch:
    image: docker.elastic.co/elasticsearch/elasticsearch:8.15.0
    container_name: ticket-elasticsearch
    environment:
      - discovery.type=single-node
      - xpack.security.enabled=false       # Disable auth for dev
      - "ES_JAVA_OPTS=-Xms256m -Xmx256m"   # Limit memory
    ports:
      - "9200:9200"
    volumes:
      - esdata:/var/lib/elasticsearch/data

  kibana:
    image: docker.elastic.co/kibana/kibana:8.15.0
    container_name: ticket-kibana
    ports:
      - "5601:5601"                         # Kibana dashboard
    environment:
      ELASTICSEARCH_HOSTS: http://elasticsearch:9200
    depends_on:
      - elasticsearch
```

#### 12.2 Movie Index Mapping

```javascript
// server/src/search/movieIndex.js
const movieMapping = {
  mappings: {
    properties: {
      title:       { type: 'text', analyzer: 'standard',
                     fields: { keyword: { type: 'keyword' },          // Exact match
                               autocomplete: { type: 'search_as_you_type' } } },  // Autocomplete
      description: { type: 'text' },
      genre:       { type: 'keyword' },       // Filter (exact match)
      language:    { type: 'keyword' },       // Filter
      rating:      { type: 'keyword' },       // Filter
      release_date:{ type: 'date' },          // Range query
      duration_minutes: { type: 'integer' },
      is_active:   { type: 'boolean' },
      poster_url:  { type: 'keyword', index: false },  // Stored but not searchable
      venues:      { type: 'nested', properties: {     // Nested: which venues show this movie
        city:      { type: 'keyword' },
        venue_name:{ type: 'text' },
      }},
    },
  },
};
```

#### 12.3 Search API Endpoints

| Method | Endpoint | Description | Example |
|--------|----------|-------------|--------|
| GET | `/api/search/movies?q=avenger` | Full-text search | Fuzzy matching, typo-tolerant |
| GET | `/api/search/autocomplete?q=pus` | Autocomplete | Returns "Pushpa 2", "Pushpa: The Rise" |
| GET | `/api/search/movies?genre=action&language=hindi` | Filtered search | Combine text + filters |

#### 12.4 Search Query Implementation

```javascript
// Full-text search with fuzzy matching + filters
const searchMovies = async (query, filters) => {
  const result = await esClient.search({
    index: 'movies',
    body: {
      query: {
        bool: {
          must: query ? [{
            multi_match: {
              query,
              fields: ['title^3', 'description', 'genre'],  // title has 3x weight
              fuzziness: 'AUTO',                              // Typo tolerance
            }
          }] : [{ match_all: {} }],
          filter: [
            ...(filters.genre ? [{ term: { genre: filters.genre } }] : []),
            ...(filters.language ? [{ term: { language: filters.language } }] : []),
            { term: { is_active: true } },
          ],
        },
      },
      highlight: {
        fields: { title: {}, description: {} },   // Highlight matching text
      },
    },
  });
  return result.hits.hits;
};
```

#### 12.5 Kafka → Elasticsearch Sync Consumer

```javascript
// When a movie is added/updated in PostgreSQL:
// 1. API publishes 'movie.created' or 'movie.updated' to Kafka
// 2. This consumer picks it up and indexes in Elasticsearch

// Consumer group: 'search-group'
consumer.run({
  eachMessage: async ({ message }) => {
    const event = JSON.parse(message.value.toString());
    switch (event.eventType) {
      case 'movie.created':
      case 'movie.updated':
        await esClient.index({
          index: 'movies',
          id: event.data.id,           // Use PostgreSQL ID as ES document ID
          body: event.data,
        });
        break;
      case 'movie.deleted':
        await esClient.delete({ index: 'movies', id: event.data.id });
        break;
    }
  },
});
```

#### 12.6 Data Sync Architecture

```
  PostgreSQL (Source of Truth)
       │
       │ Admin creates/updates movie
       ▼
  Express API → publishEvent('movie-events', { type: 'movie.created', ... })
       │
       ▼
  Kafka Topic: movie-events
       │
       ▼
  Search Consumer (groupId: 'search-group')
       │
       ▼
  Elasticsearch (Search Index)
       │
       ▼
  GET /api/search/movies?q=pushpa  →  Fast full-text search with autocomplete
```

### 📦 Deliverables
- [ ] Elasticsearch + Kibana running in Docker
- [ ] Movie index with proper mapping (text, keyword, nested, search_as_you_type)
- [ ] Full-text search API with fuzzy matching
- [ ] Autocomplete API
- [ ] Filtered search (genre + language + rating)
- [ ] Kafka consumer syncing movies from PostgreSQL → Elasticsearch
- [ ] Initial bulk index script (index all existing movies)

### 🆓 Free Resources
- [Elasticsearch Docs](https://www.elastic.co/guide/en/elasticsearch/reference/current/index.html)
- [Kibana](http://localhost:5601) — Visual data explorer
- [@elastic/elasticsearch](https://www.npmjs.com/package/@elastic/elasticsearch) — Node.js client

---

## 📌 Section 13 — Cassandra + Audit Logs & Analytics

**📅 Maps to: Day 29 (first half)** (1 hour)

### Goals
- [ ] Set up Cassandra via Docker
- [ ] Design Cassandra tables for audit logs and analytics
- [ ] Kafka consumer to write events → Cassandra
- [ ] Analytics API endpoints
- [ ] Understand Cassandra data modeling (query-first design)

### Tasks

#### 13.1 Why Cassandra? (PostgreSQL vs Cassandra)

```
PostgreSQL                              Cassandra
──────────                              ─────────
• Relational (ACID)                     • NoSQL (AP — Available + Partition tolerant)
• Best for: bookings, payments          • Best for: audit logs, analytics, time-series
  (consistency matters)                   (write-heavy, massive scale)
• Vertical scaling                      • Horizontal scaling (add nodes)
• Complex queries (JOINs)               • Simple queries (no JOINs — query-first design)
• ~10K writes/sec                       • ~100K+ writes/sec

We use BOTH:
• PostgreSQL = transactional data (bookings, payments) — consistency
• Cassandra = audit logs, analytics — write throughput, scale
```

#### 13.2 Docker Setup

```yaml
# Add to docker-compose.yml
  cassandra:
    image: cassandra:4.1
    container_name: ticket-cassandra
    ports:
      - "9042:9042"
    environment:
      - CASSANDRA_CLUSTER_NAME=ticket-cluster
      - MAX_HEAP_SIZE=256M
      - HEAP_NEWSIZE=128M
    volumes:
      - cassandradata:/var/lib/cassandra
```

#### 13.3 Cassandra Schema (Query-First Design)

```cql
-- Keyspace
CREATE KEYSPACE IF NOT EXISTS ticket_analytics
WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1};

USE ticket_analytics;

-- Table 1: Audit Log (every domain event)
-- Query: "Show all events for booking X" → partition by booking_id
CREATE TABLE IF NOT EXISTS booking_audit_log (
    booking_id UUID,
    event_time TIMESTAMP,
    event_type TEXT,              -- 'booking.created', 'booking.confirmed'
    actor_id UUID,                -- user who triggered it
    event_data TEXT,              -- JSON payload
    source TEXT,                  -- 'booking-service', 'payment-service'
    PRIMARY KEY (booking_id, event_time)
) WITH CLUSTERING ORDER BY (event_time DESC);  -- Latest events first

-- Table 2: Daily Booking Stats
-- Query: "How many bookings on date X for movie Y?" → partition by date
CREATE TABLE IF NOT EXISTS daily_booking_stats (
    date DATE,
    movie_id INT,
    city TEXT,
    total_bookings COUNTER,
    total_revenue COUNTER,        -- Store in paise/cents (integer)
    total_seats COUNTER,
    PRIMARY KEY (date, movie_id, city)
);

-- Table 3: User Activity Log
-- Query: "Show last 50 actions by user X" → partition by user_id
CREATE TABLE IF NOT EXISTS user_activity (
    user_id UUID,
    activity_time TIMESTAMP,
    activity_type TEXT,           -- 'login', 'search', 'booking', 'payment'
    details TEXT,                 -- JSON
    PRIMARY KEY (user_id, activity_time)
) WITH CLUSTERING ORDER BY (activity_time DESC);
```

> **Key Cassandra concept:** Tables are designed around QUERIES, not entities. You may duplicate data across tables — that's normal in Cassandra.

#### 13.4 Kafka → Cassandra Consumer

```javascript
// server/src/events/consumers/analyticsConsumer.js
// Consumer group: 'analytics-group'
// Reads ALL booking-events and writes to Cassandra

consumer.run({
  eachMessage: async ({ message }) => {
    const event = JSON.parse(message.value.toString());
    
    // Write to audit log
    await cassandraClient.execute(
      'INSERT INTO booking_audit_log (booking_id, event_time, event_type, actor_id, event_data, source) VALUES (?, ?, ?, ?, ?, ?)',
      [event.data.bookingId, new Date(), event.eventType, event.data.userId, 
       JSON.stringify(event.data), event.metadata.source],
      { prepare: true }
    );

    // Update daily stats (counter table)
    if (event.eventType === 'booking.confirmed') {
      await cassandraClient.execute(
        'UPDATE daily_booking_stats SET total_bookings = total_bookings + 1, total_seats = total_seats + ? WHERE date = ? AND movie_id = ? AND city = ?',
        [event.data.seats.length, new Date().toISOString().split('T')[0], 
         event.data.movieId, event.data.city],
        { prepare: true }
      );
    }
  },
});
```

#### 13.5 Analytics API Endpoints

| Method | Endpoint | Source | Description |
|--------|----------|--------|------------|
| GET | `/api/analytics/booking/:id/audit` | Cassandra | Full audit trail for a booking |
| GET | `/api/analytics/daily?date=2026-09-25` | Cassandra | Daily booking stats |
| GET | `/api/analytics/user/:id/activity` | Cassandra | User activity history |

### 📦 Deliverables
- [ ] Cassandra running in Docker
- [ ] 3 Cassandra tables (audit log, daily stats, user activity)
- [ ] Kafka → Cassandra analytics consumer
- [ ] Analytics API endpoints
- [ ] Understand Cassandra data modeling vs SQL

### 🆓 Free Resources
- [Cassandra Docs](https://cassandra.apache.org/doc/latest/)
- [cassandra-driver](https://www.npmjs.com/package/cassandra-driver) — Node.js client
- [DataStax Academy](https://www.datastax.com/dev) — Free Cassandra courses

---

## 📌 Section 14 — CDC Pipeline: PostgreSQL → Kafka → Elasticsearch

**📅 Maps to: Day 29 (second half)** (1 hour) ⭐ **Advanced Data Engineering**

### Goals
- [ ] Set up Debezium for Change Data Capture (CDC)
- [ ] Stream PostgreSQL changes → Kafka automatically
- [ ] Consume CDC events → update Elasticsearch
- [ ] Understand WAL (Write-Ahead Log) based CDC
- [ ] Compare CDC vs application-level events

### Tasks

#### 14.1 What is CDC? (Why it matters)

```
Without CDC (Day 12 approach):           With CDC (Day 14 approach):
──────────────────────────               ─────────────────────────
App code explicitly publishes            Debezium watches PostgreSQL's WAL
events after DB writes.                  and auto-captures ALL changes.

Problem: If app crashes AFTER            No data loss — WAL is durable.
DB write but BEFORE publishing           Every INSERT/UPDATE/DELETE is
event → data is lost/inconsistent.       captured automatically.

  App → DB write                           App → DB write
  App → Kafka publish  ← can fail!              ↓
                                         PostgreSQL WAL
                                              ↓ (Debezium reads)
                                         Kafka topic (auto)
```

#### 14.2 Docker Setup (Debezium + Kafka Connect)

```yaml
# Add to docker-compose.yml
  debezium:
    image: debezium/connect:2.7
    container_name: ticket-debezium
    ports:
      - "8083:8083"
    environment:
      BOOTSTRAP_SERVERS: redpanda:9092
      GROUP_ID: debezium-cluster
      CONFIG_STORAGE_TOPIC: debezium-configs
      OFFSET_STORAGE_TOPIC: debezium-offsets
      STATUS_STORAGE_TOPIC: debezium-status
    depends_on:
      - redpanda
      - postgres
```

#### 14.3 Register PostgreSQL Connector

```bash
# Register Debezium PostgreSQL connector via REST API
curl -X POST http://localhost:8083/connectors -H 'Content-Type: application/json' -d '{
  "name": "ticket-postgres-connector",
  "config": {
    "connector.class": "io.debezium.connector.postgresql.PostgresConnector",
    "database.hostname": "postgres",
    "database.port": "5432",
    "database.user": "user",
    "database.password": "pass",
    "database.dbname": "ticketdb",
    "database.server.name": "ticketdb",
    "table.include.list": "public.movies,public.bookings,public.shows",
    "plugin.name": "pgoutput",
    "topic.prefix": "cdc"
  }
}'
```

This creates Kafka topics automatically:
- `cdc.public.movies` — all changes to movies table
- `cdc.public.bookings` — all changes to bookings table  
- `cdc.public.shows` — all changes to shows table

#### 14.4 CDC Event Format

```json
// When an admin updates a movie title in PostgreSQL:
// Debezium automatically publishes to 'cdc.public.movies':
{
  "before": { "id": 1, "title": "Pushpa 2", "genre": "Action" },
  "after":  { "id": 1, "title": "Pushpa 2: The Rule", "genre": "Action" },
  "op": "u",        // c=create, u=update, d=delete, r=read(snapshot)
  "source": {
    "db": "ticketdb",
    "table": "movies",
    "lsn": 123456    // PostgreSQL WAL position (exactly-once tracking)
  }
}
```

#### 14.5 CDC → Elasticsearch Sync Consumer

```javascript
// server/src/events/consumers/cdcSearchConsumer.js
// Consumes CDC events and updates Elasticsearch

consumer.subscribe({ topics: ['cdc.public.movies'] });

consumer.run({
  eachMessage: async ({ message }) => {
    const change = JSON.parse(message.value.toString());
    
    switch (change.op) {
      case 'c': // CREATE
      case 'u': // UPDATE
        await esClient.index({
          index: 'movies',
          id: change.after.id.toString(),
          body: change.after,
        });
        break;
      case 'd': // DELETE
        await esClient.delete({
          index: 'movies',
          id: change.before.id.toString(),
        });
        break;
    }
  },
});
```

#### 14.6 Complete CDC Pipeline

```
  ┌──────────────┐        ┌─────────────┐        ┌──────────────┐
  │  PostgreSQL  │──WAL──▶│  Debezium   │──────▶│  Kafka/      │
  │  (Source of  │        │  (CDC       │        │  Redpanda    │
  │   Truth)     │        │   Connector)│        │              │
  └──────────────┘        └─────────────┘        └──────┬───────┘
                                                        │
                                           ┌────────────┼────────────┐
                                           ▼            ▼            ▼
                                    ┌────────────┐ ┌─────────┐ ┌──────────┐
                                    │Elasticsearch│ │Cassandra│ │  Any new │
                                    │(Search)     │ │(Audit)  │ │  service │
                                    └────────────┘ └─────────┘ └──────────┘

  Benefits:
  ✅ No code changes needed when adding new consumers
  ✅ No data loss (WAL-based, not app-level)
  ✅ Exactly-once semantics (LSN tracking)
  ✅ Works for ALL tables, not just ones with explicit event publishing
```

### 📦 Deliverables
- [ ] Debezium running in Docker
- [ ] PostgreSQL CDC connector registered
- [ ] CDC events flowing to Kafka topics automatically
- [ ] CDC → Elasticsearch consumer (replaces Day 12 app-level sync)
- [ ] Verify: update movie in PostgreSQL → auto-appears in Elasticsearch
- [ ] Understand WAL-based CDC vs application-level events

### 🆓 Free Resources
- [Debezium Docs](https://debezium.io/documentation/)
- [Debezium Tutorial](https://debezium.io/documentation/reference/tutorial.html)
- [PostgreSQL WAL](https://www.postgresql.org/docs/current/wal-intro.html)

---

## 📌 Section 15 — Integration, Final Architecture + Updated HLD/LLD

**📅 Maps to: Day 30** (2 hours) ⭐ **Bringing Everything Together**

### Goals
- [ ] Integrate all services end-to-end
- [ ] Update docker-compose with ALL services
- [ ] Update HLD with event-driven architecture
- [ ] Update LLD with Kafka, Elasticsearch, Cassandra
- [ ] Final testing, screenshots, demo recording

### Tasks

#### 15.1 Final Architecture Diagram

```
                    ┌──────────────────────────────────────────────────┐
                    │                   NGINX                          │
                    │         API Gateway + Load Balancer              │
                    └───────────────────┬──────────────────────────────┘
                                        │
              ┌─────────────────────────┼─────────────────────────┐
              ▼                         ▼                         ▼
        ┌───────────┐           ┌───────────┐           ┌───────────┐
        │ Express 1 │           │ Express 2 │           │ Express 3 │
        └─────┬─────┘           └─────┬─────┘           └─────┬─────┘
              │                       │                       │
    ┌─────────┼───────────────────────┼───────────────────────┼──────────┐
    │         │                       │                       │          │
    ▼         ▼                       ▼                       ▼          ▼
┌────────┐ ┌──────────┐        ┌───────────┐          ┌────────────┐ ┌────────┐
│ Redis  │ │PostgreSQL│        │Kafka/     │          │Socket.IO   │ │BullMQ  │
│        │ │          │        │Redpanda   │          │(WebSocket) │ │Workers │
│• Cache │ │• Primary │        │           │          └────────────┘ └────────┘
│• Locks │ │• Replica │        │ Topics:   │
│• Queue │ └─────┬────┘        │ booking-  │
└────────┘       │             │ payment-  │
            Debezium           │ seat-     │
            (CDC) ─────────────│ movie-    │
                               │ cdc.*     │
                               └─────┬─────┘
                                     │
                          ┌──────────┼──────────┐
                          ▼          ▼          ▼
                   ┌────────────┐ ┌─────────┐ ┌──────────────┐
                   │Elasticsearch│ │Cassandra│ │Notification  │
                   │(Search)     │ │(Audit & │ │Consumer      │
                   │• Movies     │ │Analytics│ │(Email, SMS)  │
                   │• Autocomplete│ │• Logs  │ └──────────────┘
                   └────────────┘ │• Stats  │
                                  └─────────┘
```

#### 15.2 Final docker-compose.yml (ALL 12 services)

| Service | Port | Purpose |
|---------|------|--------|
| Nginx | 80 | API Gateway + Load Balancer |
| Express ×3 | 5001-5003 | API Servers |
| BullMQ Worker | — | Background jobs |
| PostgreSQL | 5432 | Primary database |
| Redis | 6379 | Cache + Locks + Queue |
| Redpanda (Kafka) | 9092 | Event streaming |
| Redpanda Console | 8484 | Kafka UI |
| Elasticsearch | 9200 | Full-text search |
| Kibana | 5601 | Elasticsearch UI |
| Cassandra | 9042 | Audit logs + Analytics |
| Debezium | 8083 | CDC connector |

#### 15.3 Update HLD & LLD
- Add event-driven architecture section to HLD
- Add Kafka topics, consumer groups to LLD
- Add Cassandra schema to LLD
- Add Elasticsearch mapping to LLD
- Add CDC pipeline diagram
- Update trade-offs section

### 📦 Deliverables
- [ ] All 12 services running via `docker-compose up -d`
- [ ] End-to-end flow: book ticket → Kafka event → email + audit log + search update
- [ ] CDC: update movie in DB → auto-syncs to Elasticsearch
- [ ] Updated HLD document with event-driven architecture
- [ ] Updated LLD document with all new schemas
- [ ] Demo recording / screenshots
- [ ] Final README polish

### 🆓 Free Resources
- [Docker Compose Docs](https://docs.docker.com/compose/)
- [Excalidraw](https://excalidraw.com) — Final architecture diagram

---

## 📊 System Design Concepts Covered After 30 Days

| Concept | Status | Where | Practical? |
|---------|--------|-------|------------|
| REST API Design | ✅ | Day 2-4 | ✅ Code |
| Authentication (JWT) | ✅ | Day 2 | ✅ Code |
| Authorization (RBAC) | ✅ | Day 2-3 | ✅ Code |
| Database Design (SQL) | ✅ | Day 1 | ✅ Code |
| Database Indexing | ✅ | Day 1, 5 | ✅ Code |
| Caching (Redis) | ✅ | Day 5 | ✅ Code |
| Cache Invalidation | ✅ | Day 5 | ✅ Code |
| Concurrency Control | ✅ | Day 4 | ✅ Code |
| Distributed Locking | ✅ | Day 4 | ✅ Code |
| Optimistic Locking | ✅ | Day 4 | ✅ Code |
| Message Queues (BullMQ) | ✅ | Day 6 | ✅ Code |
| Background Jobs / Workers | ✅ | Day 6 | ✅ Code |
| Dead Letter Queue | ✅ | Day 6 | ✅ Code |
| Cron / Scheduled Jobs | ✅ | Day 6 | ✅ Code |
| WebSockets (Real-time) | ✅ | Day 6 | ✅ Code |
| **API Gateway (Nginx)** | ✅ | **Day 7** | ✅ **Config** |
| **Load Balancer (Nginx)** | ✅ | **Day 7** | ✅ **Config** |
| **Reverse Proxy** | ✅ | **Day 7** | ✅ **Config** |
| **Horizontal Scaling** | ✅ | **Day 7** | ✅ **Docker + PM2** |
| Rate Limiting (2-layer) | ✅ | Day 7 | ✅ Nginx + Express |
| Circuit Breaker | ✅ | Day 7 | ✅ Code |
| Idempotency | ✅ | Day 7 | ✅ Code |
| Security (Helmet, CORS) | ✅ | Day 7 | ✅ Code |
| Structured Logging | ✅ | Day 8 | ✅ Code |
| Request Tracing / Correlation ID | ✅ | Day 8 | ✅ Code |
| API Documentation (Swagger) | ✅ | Day 8 | ✅ Code |
| Health Checks | ✅ | Day 7 | ✅ Code |
| SSL Termination | ✅ | Day 7 | ✅ Nginx Config |
| Gzip Compression | ✅ | Day 7 | ✅ Nginx Config |
| State Machine (Booking) | ✅ | Day 4 | ✅ Code |
| Pagination | ✅ | Day 3 | ✅ Code |
| Database Replication | ✅ | Day 10 | 📄 HLD Doc |
| Containerization (Docker) | ✅ | Day 7 | ✅ docker-compose |
| HLD | ✅ | Day 1, 10, 15 | 📄 Docs |
| LLD | ✅ | Day 10, 15 | 📄 Docs |
| **Event-Driven Architecture** | ✅ | **Day 11** | ✅ **Kafka Code** |
| **Event Streaming (Kafka)** | ✅ | **Day 11** | ✅ **Redpanda Docker** |
| **Domain Events** | ✅ | **Day 11** | ✅ **Producer + Consumer** |
| **Consumer Groups (Fan-out)** | ✅ | **Day 11** | ✅ **Multiple Consumers** |
| **Full-Text Search (Elasticsearch)** | ✅ | **Day 12** | ✅ **ES + Kibana** |
| **Search Autocomplete** | ✅ | **Day 12** | ✅ **search_as_you_type** |
| **NoSQL (Cassandra)** | ✅ | **Day 13** | ✅ **Docker + CQL** |
| **Query-First Data Modeling** | ✅ | **Day 13** | ✅ **Cassandra Schema** |
| **Audit Logging** | ✅ | **Day 13** | ✅ **Kafka → Cassandra** |
| **CDC (Change Data Capture)** | ✅ | **Day 14** | ✅ **Debezium** |
| **WAL-based Streaming** | ✅ | **Day 14** | ✅ **PG WAL → Kafka** |
| **Data Pipeline** | ✅ | **Day 14** | ✅ **CDC → Kafka → ES** |

**Final Coverage: ~97% of System Design Interview Topics** 🎯

> 🟢 **46 out of 48 concepts are practically implemented** (not just documented)
> This project covers more system design concepts than most senior engineer portfolios.

---

## 🚀 Quick Start (After Building)

### Option 1: Full Stack with Docker (Recommended — demonstrates Nginx + LB)
```bash
# Clone the repo
git clone https://github.com/yourusername/ticketBookingSystem.git
cd ticketBookingSystem

# Start EVERYTHING: Nginx + Express×3 + Worker + PG + Redis + Kafka + ES + Cassandra + Debezium
docker-compose up -d

# App available at:
# → http://localhost           (React frontend via Nginx)
# → http://localhost/api       (API via Nginx → Load Balanced Express)
# → http://localhost/api-docs  (Swagger documentation)
# → http://localhost:8484      (Redpanda/Kafka Console)
# → http://localhost:5601      (Kibana — Elasticsearch UI)
# → http://localhost:8083      (Debezium CDC connectors)
```

### Option 2: Local Development (without Docker)
```bash
# Prerequisites: PostgreSQL + Redis running locally

# Backend
cd server
cp .env.example .env
npm install
npm run migrate
npm run seed
npm run dev          # Single instance
# OR
npx pm2 start ecosystem.config.js  # 3 instances (cluster mode)

# Frontend
cd ../client
npm install
npm run dev
```

---

## 📝 License

MIT

---

> Built as a **System Design Portfolio Project** demonstrating production-grade architecture patterns, concurrency handling, caching strategies, event-driven design, CDC pipelines, and scalable distributed systems.
