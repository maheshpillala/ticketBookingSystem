/**
 * middleware/rateLimiter.js — Section 7: Two-Layer Rate Limiting (Express layer)
 *
 * ARCHITECTURE: Defence-in-Depth (two layers)
 * ─────────────────────────────────────────────
 *  Layer 1 — Nginx (nginx.conf)
 *    • limit_req_zone  zone=general  rate=30r/s   (all routes)
 *    • limit_req_zone  zone=auth     rate=5r/m    (/api/auth/*)
 *    • limit_req_zone  zone=booking  rate=10r/m   (/api/bookings/*)
 *    → Blocked at the gateway before the request even hits Node.js
 *
 *  Layer 2 — Express (this file)
 *    • globalLimiter   100 req / 15 min  (all routes)
 *    • authLimiter     10  req / 15 min  (/api/auth/*)
 *    • bookingLimiter  5   req / 1 min   (/api/bookings/* — seat-lock heavy)
 *    → Catches direct requests to Express (bypassing Nginx in dev), and
 *      provides app-level counters that work even behind a CDN.
 *
 * WHY TWO LAYERS?
 *   Nginx blocks at the network level — very cheap (no JS execution).
 *   Express blocks at the app level  — can use per-user keys instead of per-IP.
 *   If an attacker uses a residential proxy pool to bypass IP rate limiting,
 *   Express can rate-limit by userId (authenticated routes).
 */

import rateLimit from 'express-rate-limit';

// ── Helper: standard error response ──────────────────────────────────────────
const tooManyRequestsResponse = (message) => ({
  status: 'fail',
  error: 'RATE_LIMIT_EXCEEDED',
  message,
  retryAfter: 'See Retry-After header',
});

// ── 1. Global Limiter ─────────────────────────────────────────────────────────
// Applies to ALL routes mounted after app.use(globalLimiter).
// 100 requests per 15-minute window is generous for normal browsing.
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,          // 15 minutes
  max: 100,                           // 100 requests per window per IP
  standardHeaders: true,              // Set RateLimit-* response headers (RFC 6585)
  legacyHeaders: false,               // Disable deprecated X-RateLimit-* headers
  message: tooManyRequestsResponse(
    'Too many requests. Please try again after 15 minutes.',
  ),
  // Trust X-Forwarded-For from Nginx (app sits behind reverse proxy)
  // app.set('trust proxy', 1) must be set in app.js for this to work correctly.
  skipSuccessfulRequests: false,      // Count ALL requests (including 200s)
  skipFailedRequests: false,
});

// ── 2. Auth Limiter ───────────────────────────────────────────────────────────
// Stricter because login/register are brute-force targets.
// Applied in authRoutes.js ON TOP of globalLimiter.
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,          // 15 minutes
  max: 10,                            // Only 10 attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  message: tooManyRequestsResponse(
    'Too many authentication attempts. Please try again after 15 minutes.',
  ),
});

// ── 3. Booking Limiter ────────────────────────────────────────────────────────
// Applied to /api/bookings routes.
// Lock-seats is a heavy operation: Redis SETNX + DB write + Socket emit.
// 5 bookings per minute is very generous for real users; scripts will be blocked.
export const bookingLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,           // 1 minute
  max: 5,                             // 5 booking operations per minute per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: tooManyRequestsResponse(
    'Booking rate limit exceeded. Please wait a minute before trying again.',
  ),
});
