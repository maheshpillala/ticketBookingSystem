import { Worker } from 'bullmq';
import { redisConnection } from '../config/redis.js';
import { expirePendingBookings } from '../services/bookingService.js';

// The DB booking owns its hold. Never sweep a seat independently of its booking.
const cleanupWorker = new Worker(
  'cleanup-queue',
  async (job) => {
    switch (job.name) {
      case 'expire-stale-locks':
        return await expirePendingBookings();

      case 'expire-pending-bookings':
        return await expirePendingBookings();

      default:
        console.warn(`⚠️  [CleanupWorker] Unknown job type: ${job.name}`);
    }
  },
  {
    connection: redisConnection,
    concurrency: 1, // Safety: only ONE cleanup job runs at a time
  }
);

// ─── Event Listeners ──────────────────────────────────────────────────────────

cleanupWorker.on('completed', (job, result) => {
  console.log(`✅ [CleanupWorker] Job ${job.id} ("${job.name}") completed → ${JSON.stringify(result)}`);
});

cleanupWorker.on('failed', (job, err) => {
  console.error(`❌ [CleanupWorker] Job ${job?.id} ("${job?.name}") failed: ${err.message}`);
});

cleanupWorker.on('error', (err) => {
  console.error('❌ [CleanupWorker] Worker error:', err.message);
});

console.log('🚀 [CleanupWorker] Started — listening on cleanup-queue (concurrency: 1)');

export default cleanupWorker;
