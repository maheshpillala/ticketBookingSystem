/**
 * Cleanup Queue — Producer (Section 6)
 *
 * Responsible for scheduling repeatable cron-based cleanup jobs.
 *
 * Jobs scheduled:
 *   • expire-stale-locks       — every 1 minute  → release Redis locks on seats
 *                                                   locked > 5 minutes
 *   • expire-pending-bookings  — every 2 minutes → cancel unpaid bookings,
 *                                                   release their seats back to available
 *
 * Why cron jobs for cleanup?
 *   When a user locks seats but never pays, those seats stay locked for 5 min
 *   via the Redis TTL. But what if Redis restarts and loses the TTL key?
 *   Or what if a booking record in the DB stays PENDING forever?
 *   The cron jobs are the safety net — they scan and clean up stragglers.
 *
 *   This pattern is called "sweeper" or "reaper" in distributed systems.
 */

import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const cleanupQueue = new Queue('cleanup-queue', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { count: 100 },
    removeOnFail: { count: 500 },
  },
});

/**
 * Schedule the repeatable cron jobs for cleanup.
 * Should be called ONCE on server startup.
 *
 * BullMQ uses the cron pattern as a unique key — calling this multiple
 * times is idempotent (won't create duplicate schedules).
 */
export const scheduleCleanupJobs = async () => {
  // ── Release seat locks older than SEAT_LOCK_TTL ──
  await cleanupQueue.add(
    'expire-stale-locks',
    { reason: 'cron-scheduled-cleanup' },
    {
      repeat: { pattern: '* * * * *' }, // Every minute (cron syntax)
      jobId: 'cron-expire-stale-locks', // Stable ID prevents duplicates
    }
  );

  // ── Cancel pending bookings that exceeded their payment window ──
  await cleanupQueue.add(
    'expire-pending-bookings',
    { reason: 'cron-scheduled-cleanup' },
    {
      repeat: { pattern: '*/2 * * * *' }, // Every 2 minutes
      jobId: 'cron-expire-pending-bookings',
    }
  );

  console.log('⏰ [CleanupQueue] Cron jobs scheduled:');
  console.log('   • expire-stale-locks       → every 1 min');
  console.log('   • expire-pending-bookings  → every 2 min');
};
