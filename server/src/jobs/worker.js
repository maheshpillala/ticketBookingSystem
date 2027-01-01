/**
 * jobs/worker.js — Section 7: Standalone Worker Entry-Point
 *
 * PURPOSE
 * -------
 * This file is the entry-point for the DEDICATED WORKER PROCESS.
 * It is used in two scenarios:
 *
 *   1. Docker (production-like):
 *      The `worker` service in docker-compose.yml runs:
 *        command: node src/jobs/worker.js
 *      It is a completely separate container with no HTTP server.
 *
 *   2. PM2 (local dev without Docker):
 *      The `ticket-worker` app in ecosystem.config.js runs:
 *        script: 'src/jobs/worker.js'
 *
 * WHY A SEPARATE PROCESS?
 * -----------------------
 * In app.js, workers are imported inline (shared process) for convenience
 * during development. In production, you want workers separate because:
 *
 *   • Workers run long/CPU-bound tasks (email, cleanup, reports).
 *     They shouldn't compete with HTTP request handling for the event loop.
 *
 *   • Workers can be scaled independently (more workers = more throughput).
 *     You don't need to scale the API servers to get more job processing.
 *
 *   • If a worker crashes (memory leak, unhandled rejection), it doesn't
 *     take down the API servers.
 *
 *   • Zero-downtime restarts: you can restart workers without dropping
 *     in-flight HTTP requests.
 *
 * WHAT THIS FILE DOES
 * -------------------
 * It imports all three worker modules (each registers itself with BullMQ)
 * and starts the cron scheduler. That's it — BullMQ handles the rest.
 */

import { testConnection }      from '../config/db.js';
import { testRedisConnection } from '../config/redis.js';
import { scheduleAll }         from './cronScheduler.js';

// Importing a worker module causes it to create a BullMQ Worker instance
// and register its job handler. No further setup needed.
import './bookingWorker.js';
import './cleanupWorker.js';
import './reportWorker.js';

console.log('🔧 Worker process starting...');
console.log(`   PID:         ${process.pid}`);
console.log(`   Environment: ${process.env.NODE_ENV || 'development'}`);

// Verify connectivity at startup
(async () => {
  const dbOk    = await testConnection();
  const redisOk = await testRedisConnection();

  if (!dbOk || !redisOk) {
    console.error('❌ Worker: failed to connect to required services. Exiting.');
    process.exit(1);
  }

  // Register all repeatable cron jobs
  await scheduleAll();

  console.log('✅ Worker process ready — processing jobs from BullMQ queues');
  console.log('   Queues: booking-queue | cleanup-queue | report-queue\n');
})();

// Graceful shutdown: let in-flight jobs finish before exiting
const shutdown = (signal) => {
  console.log(`\n[Worker] Received ${signal}. Shutting down gracefully...`);
  // BullMQ workers will complete their current job before stopping.
  // A 10-second grace period before forcing exit.
  setTimeout(() => {
    console.log('[Worker] Forcing exit after grace period.');
    process.exit(0);
  }, 10_000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
