/**
 * middleware/idempotency.js — Section 7: Idempotency for Payments
 *
 * PROBLEM
 * -------
 * A user clicks "Pay" and the network times out. Their browser retries
 * automatically (or they click again). Without idempotency, two charges
 * hit the payment gateway for the same booking.
 *
 * SOLUTION: Idempotency Keys
 * --------------------------
 * The client generates a unique UUID before initiating payment and sends it
 * as the `Idempotency-Key` request header.
 *
 * Flow:
 *   1. Client generates idempotencyKey = uuid()
 *   2. Client sends POST /api/payments  { ..., idempotencyKey }
 *      with header Idempotency-Key: <same-uuid>
 *   3. This middleware checks Redis for the key:
 *      a. Not found → allow through, store response in Redis after handler returns
 *      b. Found     → return the CACHED response immediately (no re-charge)
 *
 * REDIS KEY
 *   Pattern: idempotency:{idempotencyKey}
 *   TTL:     24 hours (enough to cover any payment retry scenario)
 *
 * NOTES
 * -----
 *   • The DB also has UNIQUE constraint on payments.idempotency_key — double safety.
 *   • This middleware is applied ONLY to payment routes (not all routes).
 *   • If Redis is down, we fail OPEN (allow the request) and rely on the DB constraint.
 */

import redis from '../config/redis.js';

const IDEMPOTENCY_TTL = 24 * 60 * 60; // 24 hours in seconds
const IDEMPOTENCY_PREFIX = 'idempotency:';

/**
 * idempotencyMiddleware
 *
 * Wrap around payment POST endpoints. Uses the Idempotency-Key header
 * (or body field) to detect and short-circuit duplicate requests.
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export async function idempotencyMiddleware(req, res, next) {
  // Accept the key from header (preferred) or body field
  const idempotencyKey =
    req.headers['idempotency-key'] || req.body?.idempotency_key;

  // If no key provided — skip (some endpoints may not require idempotency)
  if (!idempotencyKey) {
    return next();
  }

  // Validate format — must be a non-empty string ≤ 128 chars
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length > 128) {
    return res.status(400).json({
      status: 'fail',
      error: 'INVALID_IDEMPOTENCY_KEY',
      message: 'Idempotency-Key must be a string of max 128 characters.',
    });
  }

  const redisKey = `${IDEMPOTENCY_PREFIX}${req.user.id}:${req.path}:${idempotencyKey}`;

  try {
    // Check if we've already processed this key
    const cached = await redis.get(redisKey);

    if (cached) {
      // ── Duplicate request: return the stored response ──────────────────
      const { statusCode, body } = JSON.parse(cached);

      // Add header so client knows this was a cached response
      res.setHeader('Idempotent-Replayed', 'true');
      return res.status(statusCode).json(body);
    }

    // ── First-time request: intercept res.json to capture the response ──
    // We monkey-patch res.json so we can store the response AFTER the
    // handler runs, without changing any controller code.
    const originalJson = res.json.bind(res);

    res.json = async (body) => {
      // Store {statusCode, body} in Redis with TTL
      try {
        await redis.setex(
          redisKey,
          IDEMPOTENCY_TTL,
          JSON.stringify({ statusCode: res.statusCode, body }),
        );
      } catch (cacheErr) {
        // Non-fatal: log but don't block the response
        console.error('[Idempotency] Failed to cache response:', cacheErr.message);
      }

      // Call the original res.json to actually send the response
      return originalJson(body);
    };

    // Attach key to req so controllers can use it (e.g., store in DB)
    req.idempotencyKey = idempotencyKey;

    next();
  } catch (err) {
    // Redis error — fail open: allow the request through.
    // The DB UNIQUE constraint on idempotency_key is the safety net.
    console.error('[Idempotency] Redis error, failing open:', err.message);
    req.idempotencyKey = idempotencyKey;
    next();
  }
}
