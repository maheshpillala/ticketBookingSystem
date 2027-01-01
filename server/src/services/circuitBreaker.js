/**
 * services/circuitBreaker.js — Section 7: Circuit Breaker Pattern
 *
 * PROBLEM
 * -------
 * If the payment gateway (or any external service) starts failing, your API
 * keeps sending requests to it. Each attempt waits for the timeout (5–30s),
 * holds a DB connection open, and eventually your entire server's thread pool
 * is saturated with waiting requests. A cascading failure takes down your app.
 *
 * SOLUTION: Circuit Breaker (like an electrical circuit breaker)
 * ─────────────────────────────────────────────────────────────
 * The circuit has THREE states:
 *
 *   CLOSED (normal operation)
 *     └─ Requests pass through to the external service.
 *     └─ If error rate exceeds threshold → trip to OPEN.
 *
 *   OPEN (service is down — fail fast)
 *     └─ Requests are IMMEDIATELY rejected with a cached/fallback response.
 *     └─ No requests reach the failing service — prevents hammering a sick system.
 *     └─ After resetTimeout (30s) → move to HALF-OPEN to probe.
 *
 *   HALF-OPEN (probing for recovery)
 *     └─ Let ONE request through.
 *     └─ If it succeeds → close circuit (service recovered).
 *     └─ If it fails    → re-open circuit (still sick).
 *
 *
 *  CLOSED ──(errorRate > 50%)──► OPEN ──(30s timeout)──► HALF-OPEN
 *    ▲                                                        │
 *    └──────────────(success)────────────────────────────────┘
 *                                                             │
 *    OPEN ◄──────────────────(failure)──────────────────────┘
 *
 *
 * LIBRARY: opossum (production-grade circuit breaker for Node.js)
 * Package is already in package.json: "opossum": "^10.0.0"
 *
 * BREAKERS IN THIS FILE
 * ─────────────────────
 *   paymentBreaker    — wraps the simulated payment gateway call
 *   databaseBreaker   — wraps critical DB operations (optional, used for demonstration)
 *
 * HOW TO USE
 * ----------
 *   import { paymentBreaker } from '../services/circuitBreaker.js';
 *   const result = await paymentBreaker.fire(paymentData);
 */

import CircuitBreaker from 'opossum';

// ── Simulated payment gateway function ───────────────────────────────────────
// In production, replace with: axios.post('https://payment-gateway.com/charge', data)
// This simulation randomly fails 20% of the time to let you see the breaker trip.

/**
 * @param {{ bookingId: string, amount: number, method: string }} paymentData
 * @returns {Promise<{ transactionId: string, status: 'success'|'failed' }>}
 */
async function callPaymentGateway(paymentData) {
  // Simulate network latency (200–800ms)
  const latency = 200 + Math.random() * 600;
  await new Promise((resolve) => setTimeout(resolve, latency));

  // Simulate 20% failure rate (set to 1.0 to test tripping the breaker quickly)
  const FAILURE_RATE = parseFloat(process.env.PAYMENT_FAILURE_RATE || '0.2');
  if (Math.random() < FAILURE_RATE) {
    throw new Error('Payment gateway timeout — upstream unavailable');
  }

  return {
    transactionId: `TXN-${Date.now()}-${Math.random().toString(36).slice(2, 9).toUpperCase()}`,
    status: 'success',
    amount: paymentData.amount,
    method: paymentData.method || 'card',
    processedAt: new Date().toISOString(),
  };
}

// ── Circuit Breaker Options ───────────────────────────────────────────────────
const paymentBreakerOptions = {
  timeout: 5000,                       // 5 seconds: if the call takes longer → fail
  errorThresholdPercentage: 50,        // Trip open if 50%+ of calls fail in the rolling window
  resetTimeout: 30000,                 // After 30s in OPEN, move to HALF-OPEN to probe
  rollingCountTimeout: 10000,          // Rolling 10-second window for error rate calculation
  rollingCountBuckets: 10,             // Divide window into 10 one-second buckets
  volumeThreshold: 3,                  // Need at least 3 calls before calculating error rate
                                       // (prevents tripping on 1 failure at startup)
  name: 'payment-gateway',             // Used in metrics / dashboards
};

// ── Create the breaker ────────────────────────────────────────────────────────
export const paymentBreaker = new CircuitBreaker(callPaymentGateway, paymentBreakerOptions);

// ── Event listeners (for logging / metrics) ───────────────────────────────────

// Circuit tripped — service is down, fail fast for next 30s
paymentBreaker.on('open', () => {
  console.warn('[CircuitBreaker] ⚡ Payment circuit OPEN — failing fast, not calling gateway');
});

// Probing recovery — let one request through
paymentBreaker.on('halfOpen', () => {
  console.info('[CircuitBreaker] 🔄 Payment circuit HALF-OPEN — probing gateway...');
});

// Service recovered — resume normal operation
paymentBreaker.on('close', () => {
  console.info('[CircuitBreaker] ✅ Payment circuit CLOSED — gateway recovered');
});

// A single call timed out or threw
paymentBreaker.on('failure', (err) => {
  console.error(`[CircuitBreaker] ❌ Payment call failed: ${err.message}`);
});

// A call succeeded
paymentBreaker.on('success', (result) => {
  console.info(`[CircuitBreaker] 💳 Payment succeeded: ${result.transactionId}`);
});

// Circuit is OPEN — this request was rejected without calling the gateway
paymentBreaker.on('fallback', (result, err) => {
  console.warn(`[CircuitBreaker] 🛡️  Fallback triggered: ${err?.message}`);
});

// ── Fallback response (returned while circuit is OPEN) ────────────────────────
// Instead of an error, return a structured response the controller can handle.
paymentBreaker.fallback(() => ({
  status: 'circuit_open',
  message: 'Payment service is temporarily unavailable. Please try again in 30 seconds.',
}));

// ── Stats endpoint helper ─────────────────────────────────────────────────────
/**
 * Get current circuit breaker stats (useful for admin dashboard / health check).
 * @returns {{ state: string, stats: object }}
 */
export function getCircuitBreakerStats() {
  const stats = paymentBreaker.stats;
  return {
    state: paymentBreaker.opened
      ? 'OPEN'
      : paymentBreaker.halfOpen
      ? 'HALF-OPEN'
      : 'CLOSED',
    name: paymentBreaker.name,
    stats: {
      successes:  stats.successes,
      failures:   stats.failures,
      timeouts:   stats.timeouts,
      fallbacks:  stats.fallbacks,
      rejects:    stats.rejects,             // Rejected while circuit was OPEN
      fires:      stats.fires,               // Total calls attempted
      errorRate: `${(stats.failures / (stats.fires || 1) * 100).toFixed(1)}%`,
    },
  };
}

// ── Export the raw function too (for testing / mocking) ──────────────────────
export { callPaymentGateway };
