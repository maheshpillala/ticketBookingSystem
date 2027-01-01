# Section 6 — Real-time Seat Updates + Message Queues + Background Jobs

## What Was Built

Section 6 adds **three production-grade distributed systems** to the existing Express API:

| System | Technology | Purpose |
|--------|-----------|---------|
| WebSocket | Socket.IO | Push live seat status to all viewers of a show |
| Message Queue | BullMQ (Redis) | Decouple slow tasks (email) from the HTTP request cycle |
| Background Jobs | BullMQ Workers + Cron | Cleanup stale locks, expire pending bookings, daily reports |

---

## 1. 📡 WebSocket — Real-time Seat Updates (Day 13)

### The Problem Without WebSocket

Without real-time updates, if User A locks seat A1:
- User B, viewing the same seat map, still sees A1 as **green (available)**
- User B clicks A1 → gets a **409 Conflict error** → bad UX

With WebSocket, User B sees A1 turn **grey (locked) instantly** — no page refresh needed.

### Architecture — Room-based Events

```
User A (locks A1)                         User B (viewing same show)
     │                                          │
     │  POST /api/bookings/lock-seats           │
     │──────────────────────────────▶           │
     │                                          │
     │  bookingService.lockSeats()              │
     │    → UPDATE show_seats (DB)              │
     │    → SET seat_lock:42:101 (Redis)        │
     │    → emitSeatUpdate(showId, seatId, 'locked')
     │                          │               │
     │                          │  io.to('show:42').emit('seat-update', {...})
     │                          │──────────────▶│
     │                                    seat turns GREY instantly
```

### Room Pattern

```
socket.emit('join-show', { showId: 42 })
→ Server: socket.join('show:42')

emitSeatUpdate(42, seatId, 'locked')
→ io.to('show:42').emit('seat-update', payload)
→ Only clients in room 'show:42' receive this
```

> [!NOTE]
> Using rooms instead of broadcasting to ALL clients is efficient — 100 concurrent shows means 100 rooms. Each client only receives updates for the show they're currently viewing.

### Files Created

| File | Role |
|------|------|
| [`socketService.js`](../server/src/services/socketService.js) | Initialize Socket.IO, `emitSeatUpdate()` helper |
| [`app.js`](../server/src/app.js) | `createServer(app)` + `new SocketIOServer(httpServer)` |

### Why `httpServer` instead of `app.listen`?

Socket.IO needs to intercept the WebSocket **upgrade** handshake (HTTP → WS protocol switch). This happens at the raw Node.js `http.Server` level — Express's `app` object alone can't do it. Solution: wrap Express with `createServer(app)`, give that to Socket.IO, then call `httpServer.listen()`.

### Client-side Usage (React)

```javascript
const socket = io('http://localhost:5001');

// Join the show's room when user opens seat map
socket.emit('join-show', { showId: 42 });

// Listen for real-time updates
socket.on('seat-update', ({ seatId, status }) => {
  if (status === 'locked')    updateSeat(seatId, 'grey');
  if (status === 'booked')    updateSeat(seatId, 'red');
  if (status === 'available') updateSeat(seatId, 'green');
});
```

### When `emitSeatUpdate` is Called

| Event | Status Emitted | Triggered From |
|-------|---------------|----------------|
| User locks seats | `'locked'` | `bookingService.lockSeats()` |
| Booking confirmed (payment ok) | `'booked'` | `bookingService.confirmBooking()` |
| Booking cancelled | `'available'` | `bookingService.cancelBooking()` |
| Cleanup cron expires seats | `'available'` | `cleanupWorker.js` |

---

## 2. 📬 BullMQ — Message Queue Architecture (Day 14)

### The Problem Without a Queue

```
User clicks "Pay" → POST /api/bookings/confirm
  → Process payment (100ms)
  → Send email (2,000ms) ← USER WAITS HERE
  → Return response
```

**Total API response time: ~2,100ms.** User sees a 2-second freeze.

### With BullMQ

```
User clicks "Pay" → POST /api/bookings/confirm
  → Process payment (100ms)
  → bookingQueue.add('send-confirmation', {...}) (2ms) ← lightning fast
  → Return response immediately ✅  (102ms total)

[Background, separately]
  → Worker picks up job from Redis
  → Sends email (2,000ms)
  → Job marked complete
```

**API response time: ~102ms.** Email still gets sent, just async.

### Three Queues Created

```
booking-queue  — confirmation + cancellation emails
cleanup-queue  — stale lock release + pending booking expiry (cron)
report-queue   — daily stats report (cron)
```

### Queue Reliability Settings

```javascript
defaultJobOptions: {
  attempts: 3,                               // Retry 3 times on failure
  backoff: { type: 'exponential', delay: 2000 } // 2s → 4s → 8s delays
}
```

> [!IMPORTANT]
> After 3 failed attempts, the job stays in **failed state** — this is the Dead Letter Queue. It does NOT get deleted automatically (configured via `removeOnFail: { count: 5000 }`).

### Files Created

| File | Role |
|------|------|
| [`queues/bookingQueue.js`](../server/src/queues/bookingQueue.js) | Producer: `addConfirmationJob()`, `addCancellationJob()` |
| [`queues/cleanupQueue.js`](../server/src/queues/cleanupQueue.js) | Producer: `scheduleCleanupJobs()` (registers crons) |
| [`queues/reportQueue.js`](../server/src/queues/reportQueue.js) | Producer: `scheduleDailyReport()` |
| [`jobs/bookingWorker.js`](../server/src/jobs/bookingWorker.js) | Consumer: processes email jobs, concurrency 5 |
| [`jobs/cleanupWorker.js`](../server/src/jobs/cleanupWorker.js) | Consumer: processes cleanup jobs, concurrency 1 |
| [`jobs/reportWorker.js`](../server/src/jobs/reportWorker.js) | Consumer: generates daily report, concurrency 1 |
| [`jobs/cronScheduler.js`](../server/src/jobs/cronScheduler.js) | Registers all cron schedules on startup |

---

## 3. ⏰ Cron Jobs — Background Cleanup (Day 15)

### The Two Cron Jobs

#### expire-stale-locks (every 1 minute)

```
Finds: show_seats WHERE status='locked' AND locked_at < NOW() - 5min
Action:
  1. UPDATE show_seats → status='available'
  2. DEL seat_lock:{showId}:{seatId} from Redis
```

**Why needed?** Redis TTL handles 99% of cases. But what if:
- Redis restarted → all TTL keys lost, DB still shows `status='locked'`
- App crashed mid-booking → partial state left

This cron is the **safety net** (called a "sweeper" or "reaper" in distributed systems).

#### expire-pending-bookings (every 2 minutes)

```
Finds: bookings WHERE status='pending' AND expires_at < NOW()
Action:
  1. UPDATE bookings → status='failed'
  2. UPDATE show_seats → status='available'
  3. DEL Redis lock keys
```

**Why needed?** User locked seats and closed the browser (never paid). The seats would be stuck for 5 minutes via Redis TTL, but what if the DB booking never got cleaned up?

### Cron Idempotency

BullMQ repeatable jobs use `jobId + pattern` as a unique key:

```javascript
await cleanupQueue.add('expire-stale-locks', {}, {
  repeat: { pattern: '* * * * *' },
  jobId: 'cron-expire-stale-locks', // stable ID
});
```

Calling `scheduleAll()` on every server restart is safe — BullMQ deduplicates by `jobId`. No duplicate jobs are created.

---

## 4. 🪦 Dead Letter Queue (DLQ) Admin API (Day 15)

### What is the DLQ?

In BullMQ there is no separate "dead letter" queue data structure. Instead, failed jobs (after 3 retries) stay in the `failed` state within their original queue. You can query/retry/delete them via the BullMQ API. This effectively acts as a DLQ.

### Admin Endpoints

All routes require `admin` role (`Authorization: Bearer <admin-jwt>`):

| Method | Route | What it does |
|--------|-------|-------------|
| `GET` | `/api/admin/jobs/stats` | Queue health: waiting/active/failed counts |
| `GET` | `/api/admin/jobs/failed` | List failed jobs (DLQ inspection) |
| `POST` | `/api/admin/jobs/:queue/:id/retry` | Move job back to waiting state |
| `DELETE` | `/api/admin/jobs/:queue/:id` | Permanently delete a job |

### Example: Inspect + Retry a Failed Email Job

```bash
# 1. See all failed jobs
GET /api/admin/jobs/failed?queue=booking-queue

# 2. Retry the job (SMTP is back up now)
POST /api/admin/jobs/booking-queue/42/retry
```

### Files Created

| File | Role |
|------|------|
| [`controllers/adminJobsController.js`](../server/src/controllers/adminJobsController.js) | 4 handler functions |
| [`routes/adminJobsRoutes.js`](../server/src/routes/adminJobsRoutes.js) | Routes with `verifyToken + authorize('admin')` |

---

## 5. How Everything Wires Together

```
app.js startup:
  1. createServer(app)                        ← Node HTTP server
  2. new SocketIOServer(httpServer)           ← Socket.IO attaches
  3. initSocket(io)                           ← registers join/leave handlers
  4. import bookingWorker.js (auto-starts)    ← listens on booking-queue
  5. import cleanupWorker.js (auto-starts)    ← listens on cleanup-queue
  6. import reportWorker.js (auto-starts)     ← listens on report-queue
  7. httpServer.listen(PORT)
  8. scheduleAll()                            ← registers cron jobs in Redis

bookingService.lockSeats():
  → DB + Redis lock
  → emitSeatUpdate('locked')               ← Section 6: real-time

bookingService.confirmBooking():
  → DB transaction (booked)
  → Redis lock removed
  → emitSeatUpdate('booked')               ← Section 6: real-time
  → bookingQueue.add('send-confirmation')  ← Section 6: async email

bookingService.cancelBooking():
  → DB transaction (cancelled)
  → Redis lock removed
  → emitSeatUpdate('available')            ← Section 6: real-time
  → bookingQueue.add('send-cancellation') ← Section 6: async email
```

---

## 6. Worker Deployment Options

### Development (current): In-process workers

Workers are imported directly in `app.js` — they run in the **same** Node.js process as the API. Simple, no extra terminals needed.

### Production: Separate processes (recommended)

```bash
npm run worker:booking   # Email worker (scalable)
npm run worker:cleanup   # Cleanup cron worker
npm run worker:report    # Report worker
```

> [!TIP]
> In production with PM2:
> `pm2 start src/jobs/bookingWorker.js --name booking-worker --instances 3`
> This scales email processing horizontally without touching the API server.

---

## 7. Key System Design Concepts Covered

| Concept | Implementation |
|---------|---------------|
| **Push vs Pull** | WebSocket (push) beats polling (pull) for seat updates |
| **Message Queue** | Decouples slow tasks (email) from the API request cycle |
| **Exponential Backoff** | Failed jobs retry at 2s, 4s, 8s — avoids thundering herd |
| **Dead Letter Queue** | Failed jobs preserved for inspection + manual retry |
| **Sweeper/Reaper Pattern** | Cron jobs clean up inconsistent state (defense in depth) |
| **Idempotent Job Scheduling** | `jobId` prevents duplicate cron jobs on restart |
| **Room-based Pub/Sub** | Clients subscribe to specific show rooms — no irrelevant noise |
| **Concurrency Control** | cleanup worker: 1 (prevent races); booking worker: 5 (parallel emails) |
