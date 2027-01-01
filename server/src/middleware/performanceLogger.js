/**
 * Performance Logger Middleware (Section 5)
 *
 * Measures and logs the response time of every API request.
 * This is used to measure the before/after impact of caching.
 *
 * How it works:
 *   1. Records timestamp when request arrives
 *   2. Hooks into res.end() to capture when response is sent
 *   3. Calculates duration and logs it
 *   4. Adds X-Response-Time header for client-side monitoring
 *
 * Also injects a `_cacheStatus` field in JSON responses
 * so you can see whether the response came from cache or DB.
 *
 * Thresholds:
 *   - < 50ms  → 🟢 Fast (likely cache hit)
 *   - 50-200ms → 🟡 Normal (DB query)
 *   - > 200ms  → 🔴 Slow (needs optimization)
 */

/**
 * Response time tracking middleware
 *
 * Adds X-Response-Time header to every response.
 * Logs slow requests (> 200ms) with a warning.
 */
export const responseTimeLogger = (req, res, next) => {
  const start = process.hrtime.bigint();

  // Hook into response finish event
  res.on('finish', () => {
    const end = process.hrtime.bigint();
    const durationMs = Number(end - start) / 1_000_000; // nanoseconds → milliseconds

    // Set response time header
    res.setHeader('X-Response-Time', `${durationMs.toFixed(2)}ms`);

    // Color-coded logging
    let icon;
    if (durationMs < 50) {
      icon = '🟢';
    } else if (durationMs < 200) {
      icon = '🟡';
    } else {
      icon = '🔴';
    }

    // Only log API routes (skip health checks and static files)
    if (req.originalUrl.startsWith('/api')) {
      console.log(
        `${icon} ${req.method} ${req.originalUrl} → ${res.statusCode} (${durationMs.toFixed(2)}ms)`
      );
    }
  });

  next();
};
