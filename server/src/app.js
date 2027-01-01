import express from 'express';
import { createServer } from 'http';           // Section 6: needed for Socket.IO
import { Server as SocketIOServer } from 'socket.io'; // Section 6: real-time
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';

import { testConnection } from './config/db.js';
import { testRedisConnection } from './config/redis.js';

// ─── Section 2 imports ───
import authRoutes from './routes/authRoutes.js';
import errorHandler from './middleware/errorHandler.js';
import { globalLimiter, bookingLimiter } from './middleware/rateLimiter.js';

// ─── Section 7 imports ───
import { sanitizeBody }          from './middleware/sanitize.js';
import { idempotencyMiddleware } from './middleware/idempotency.js';
import { paymentBreaker, getCircuitBreakerStats } from './services/circuitBreaker.js';

// ─── Section 3 imports ───
import movieRoutes from './routes/movieRoutes.js';
import movieShowRoutes from './routes/movieShowRoutes.js';
import venueRoutes from './routes/venueRoutes.js';
import showRoutes from './routes/showRoutes.js';

// ─── Section 4 imports ───
import bookingRoutes from './routes/bookingRoutes.js';

// ─── Section 5 imports ───
import { responseTimeLogger } from './middleware/performanceLogger.js';
import { getCacheStats } from './utils/cache.js';

// ─── Section 6 imports ───
import { initSocket } from './services/socketService.js';
import adminJobsRoutes from './routes/adminJobsRoutes.js';
import { scheduleAll } from './jobs/cronScheduler.js';
// Workers run in-process during development (share Redis connection)
import './jobs/bookingWorker.js';
import './jobs/cleanupWorker.js';
import './jobs/reportWorker.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);  // Section 6: wrap Express with Node HTTP server
const PORT = process.env.PORT || 5000;

// ─── Section 7: Trust Proxy ───
// REQUIRED when running behind Nginx (or any reverse proxy).
// Without this, express-rate-limit sees Nginx's IP (127.0.0.1) for every
// request instead of the real client IP — every user shares one bucket.
// '1' means: trust exactly one hop of X-Forwarded-For headers.
app.set('trust proxy', 1);
const INSTANCE_ID = process.env.INSTANCE_ID || 'server-1';

// ─── Section 6: Socket.IO Setup ───
// Must use httpServer (not app) so Socket.IO can handle WebSocket upgrades
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    methods: ['GET', 'POST'],
    credentials: true,
  },
});
initSocket(io); // Register connection/join-show/leave-show handlers

// ─── Middleware Stack ───
// Request → Helmet → CORS → Morgan → Rate Limiter → JSON Parser → Routes → Error Handler

// Security headers (Helmet sets 15+ HTTP headers to prevent common attacks)
app.use(helmet());


// Section 5: Response time tracking (measures before/after caching impact)
app.use(responseTimeLogger);

// CORS — allow frontend origin with credentials (cookies)
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
}));

// Request logging (dev format: colored, concise)
app.use(morgan('dev'));

// Global rate limiter — 100 requests per 15 minutes per IP
app.use(globalLimiter);

// JSON body parser (10MB limit for potential file uploads)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Section 7: Input sanitization — MUST come AFTER body parser so req.body is parsed.
// Strips HTML special chars (XSS) and removes $ prefixed keys (NoSQL injection).
app.use(sanitizeBody);

// ─── Health Check Endpoints ───
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    instance: INSTANCE_ID,
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/health/ready', async (req, res) => {
  const dbOk = await testConnection();
  const redisOk = await testRedisConnection();

  const isReady = dbOk && redisOk;
  res.status(isReady ? 200 : 503).json({
    status: isReady ? 'ready' : 'not ready',
    instance: INSTANCE_ID,
    checks: {
      database: dbOk ? 'connected' : 'disconnected',
      redis: redisOk ? 'connected' : 'disconnected',
    },
  });
});

app.get('/health/live', (req, res) => {
  res.status(200).json({ status: 'alive' });
});

// ─── API Routes ───
app.get('/api', (req, res) => {
  res.json({
    message: '🎬 Online Ticket Booking System API',
    version: '1.0.0',
    instance: INSTANCE_ID,
    endpoints: {
      health: '/health',
      healthReady: '/health/ready',
      healthLive: '/health/live',
      auth: '/api/auth',
      movies: '/api/movies',
      cities: '/api/cities',
      venues: '/api/venues',
      shows: '/api/shows',
      bookings: '/api/bookings',
      // Section 6
      adminJobStats: '/api/admin/jobs/stats',
      adminFailedJobs: '/api/admin/jobs/failed',
      cacheStats: '/api/cache/stats',
    },
  });
});

// ── Auth routes (Section 2) ──
app.use('/api/auth', authRoutes);

// ── Core API routes (Section 3) ──
app.use('/api/movies', movieRoutes);             // GET/POST/PUT/DELETE /api/movies
app.use('/api/movies/:id/shows', movieShowRoutes); // GET /api/movies/:id/shows
app.use('/api/cities', (req, res, next) => {     // GET /api/cities (forwarded to venue router)
  req.url = '/cities' + req.url;                 // Prepend /cities so the venue router matches
  venueRoutes(req, res, next);
});
app.use('/api/venues', venueRoutes);             // GET/POST /api/venues, GET/POST /api/venues/:id/screens
app.use('/api/shows', showRoutes);               // GET /api/shows/:id/seats, POST /api/shows

// ── Booking routes (Section 4 + Section 7) ──
// bookingLimiter: 5 req/min (Section 7 two-layer rate limiting)
// idempotencyMiddleware: prevents duplicate payment charges (Section 7)
app.use('/api/bookings', bookingLimiter, idempotencyMiddleware, bookingRoutes);

// ── Cache stats (Section 5) ──
app.get('/api/cache/stats', async (req, res) => {
  const stats = await getCacheStats();
  res.json({
    status: 'success',
    message: 'Cache statistics',
    data: stats,
  });
});

// ── Admin job management (Section 6) ──
app.use('/api/admin/jobs', adminJobsRoutes);    // GET stats/failed | POST :queue/:id/retry | DELETE :queue/:id

// ── Section 7: Circuit Breaker Stats ──
// Admin endpoint to view circuit breaker state (CLOSED/OPEN/HALF-OPEN)
app.get('/api/circuit-breaker/stats', (req, res) => {
  res.json({
    status: 'success',
    data: getCircuitBreakerStats(),
  });
});

// ── Section 7: Test Payment via Circuit Breaker ──
// POST /api/payments — processes payment through the circuit breaker
// In production this would be a full controller; here it demonstrates the pattern.
app.post('/api/payments', idempotencyMiddleware, async (req, res, next) => {
  try {
    const { booking_id, amount, method } = req.body;
    if (!booking_id || !amount) {
      return res.status(400).json({
        status: 'fail',
        message: 'booking_id and amount are required',
      });
    }

    // Fire through circuit breaker (will use fallback if circuit is OPEN)
    const result = await paymentBreaker.fire({ bookingId: booking_id, amount, method });

    // Fallback returns { status: 'circuit_open', message: '...' }
    if (result?.status === 'circuit_open') {
      return res.status(503).json({
        status: 'fail',
        error: 'PAYMENT_SERVICE_UNAVAILABLE',
        message: result.message,
        retryAfter: '30 seconds',
      });
    }

    res.json({
      status: 'success',
      message: 'Payment processed successfully',
      data: result,
    });
  } catch (err) {
    next(err);
  }
});

// ─── 404 Handler ───
app.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: `Route ${req.method} ${req.originalUrl} not found`,
  });
});

// ─── Global Error Handler (Section 2) ───
// Must be AFTER all routes — Express uses the 4-param signature to identify error middleware
app.use(errorHandler);

// ─── Start Server (Section 6: httpServer instead of app.listen) ───
httpServer.listen(PORT, async () => {
  console.log(`\n🚀 Server [${INSTANCE_ID}] running on port ${PORT}`);
  console.log(`   Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`   Health:         http://localhost:${PORT}/health`);
  console.log(`   API:            http://localhost:${PORT}/api`);
  console.log(`   Auth:           http://localhost:${PORT}/api/auth`);
  console.log(`   Movies:         http://localhost:${PORT}/api/movies`);
  console.log(`   Cities:         http://localhost:${PORT}/api/cities`);
  console.log(`   Venues:         http://localhost:${PORT}/api/venues`);
  console.log(`   Shows:          http://localhost:${PORT}/api/shows`);
  console.log(`   Bookings:       http://localhost:${PORT}/api/bookings`);
  console.log(`   Payments:       http://localhost:${PORT}/api/payments`);
  console.log(`   Admin Jobs:     http://localhost:${PORT}/api/admin/jobs/stats`);
  console.log(`   Circuit Breaker:http://localhost:${PORT}/api/circuit-breaker/stats`);
  console.log(`   Socket.IO:      ws://localhost:${PORT}\n`);

  // Test connections on startup
  await testConnection();
  await testRedisConnection();

  // Section 6: Register all cron jobs once at startup
  await scheduleAll();
});

export default app;
