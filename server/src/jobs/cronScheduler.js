/**
 * Cron Scheduler — Section 6
 *
 * Centralizes all recurring cron job registrations.
 * Called ONCE on server startup from app.js.
 *
 * Why separate file?
 *   - Single source of truth for all scheduled jobs
 *   - Easy to add/remove/modify schedules
 *   - Clean separation from queue producers and workers
 *
 * Important: BullMQ repeatable jobs are stored in Redis.
 *   Calling scheduleAll() multiple times is safe — BullMQ uses the
 *   jobId + repeat pattern as a unique key and won't create duplicates.
 */

import { scheduleCleanupJobs } from '../queues/cleanupQueue.js';
import { scheduleDailyReport } from '../queues/reportQueue.js';

/**
 * Register all repeatable cron jobs.
 * Call this once during server startup.
 */
export const scheduleAll = async () => {
  console.log('\n⏰ [CronScheduler] Registering cron jobs...');

  await scheduleCleanupJobs();
  await scheduleDailyReport();

  console.log('⏰ [CronScheduler] All cron jobs registered ✅\n');
};
