// Expire bookings and their seat holds together every minute.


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
  await cleanupQueue.upsertJobScheduler('cron-expire-pending-bookings', {pattern: '* * * * *'},
    {name: 'expire-pending-bookings', data: {reason:'scheduled'}});
};
