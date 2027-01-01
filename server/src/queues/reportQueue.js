/**
 * Report Queue — Producer (Section 6)
 *
 * Schedules a daily booking stats report (generated at 2 AM every day).
 *
 * Job:
 *   • daily-report → Cron: 0 2 * * *
 *     Aggregates: total bookings, revenue, top movies, busiest venues
 *
 * In production this would send an email / Slack message / write to S3.
 * Here we log to console and persist a lightweight JSON to demonstrate the pattern.
 */

import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const reportQueue = new Queue('report-queue', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'fixed', delay: 10000 },
    removeOnComplete: { count: 30 },  // Keep last 30 (≈ 1 month)
    removeOnFail: { count: 100 },
  },
});

/**
 * Schedule the daily report cron job.
 * Idempotent — safe to call multiple times (stable jobId prevents duplicates).
 */
export const scheduleDailyReport = async () => {
  await reportQueue.add(
    'daily-report',
    { reason: 'scheduled-daily-report' },
    {
      repeat: { pattern: '0 2 * * *' }, // Every day at 2:00 AM
      jobId: 'cron-daily-report',
    }
  );

  console.log('📊 [ReportQueue] Daily report scheduled → every day at 02:00 AM');
};
