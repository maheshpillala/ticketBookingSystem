/**
 * Booking Queue — Producer (Section 6)
 *
 * Responsible for adding async jobs into the booking queue.
 * Workers (bookingWorker.js) process these jobs in a separate process.
 *
 * Jobs added by this queue:
 *   • send-confirmation  — triggered when a booking is confirmed
 *   • send-cancellation  — triggered when a booking is cancelled
 *
 * Why BullMQ?
 *   Sending an email takes 2–3 seconds (network call to SMTP server).
 *   If we do it synchronously in the API handler, the user waits.
 *   With BullMQ, we push a lightweight job payload into Redis and
 *   return the response immediately — the worker handles the rest.
 *
 * Queue Settings:
 *   • attempts: 3        → retry failed jobs up to 3 times
 *   • backoff: exponential 2s → 2s, 4s, 8s delays between retries
 *   • removeOnComplete: keep last 1000 completed jobs (for audit)
 *   • removeOnFail:     keep last 5000 failed jobs (DLQ inspection)
 */

import { Queue } from 'bullmq';
import { redisConnection } from '../config/redis.js';

export const bookingQueue = new Queue('booking-queue', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,                                      // Retry up to 3 times on failure
    backoff: { type: 'exponential', delay: 2000 },    // 2s → 4s → 8s
    removeOnComplete: { count: 1000 },                // Keep last 1000 completed jobs
    removeOnFail: { count: 5000 },                    // Keep last 5000 failed jobs (acts as DLQ)
  },
});

// ─── Job Producers ────────────────────────────────────────────────────────────

/**
 * Enqueue a booking confirmation email job.
 * Called from bookingService.js after payment is confirmed.
 *
 * @param {object} data
 * @param {string} data.bookingId   - UUID of the confirmed booking
 * @param {string} data.userEmail   - Recipient email address
 * @param {string} data.userName    - Recipient display name
 * @param {string} data.movieTitle  - Movie title for the email body
 * @param {string} data.showTime    - Show date/time
 * @param {string} data.venueName   - Venue name
 * @param {number} data.totalAmount - Total amount charged
 * @param {string[]} data.seats     - Array of seat labels e.g. ['A1', 'A2']
 * @returns {Promise<Job>} BullMQ Job object
 */
export const addConfirmationJob = async (data) => {
  const job = await bookingQueue.add('send-confirmation', data, {
    priority: 1, // High priority — user is waiting for this
  });
  console.log(`📬 [BookingQueue] Added confirmation job ${job.id} for booking ${data.bookingId}`);
  return job;
};

/**
 * Enqueue a booking cancellation email job.
 * Called from bookingService.js after a booking is cancelled.
 *
 * @param {object} data
 * @param {string} data.bookingId   - UUID of the cancelled booking
 * @param {string} data.userEmail   - Recipient email address
 * @param {string} data.userName    - Recipient display name
 * @param {string} data.movieTitle  - Movie title
 * @param {string} data.refundAmount- Refund amount (0 if no refund)
 * @returns {Promise<Job>} BullMQ Job object
 */
export const addCancellationJob = async (data) => {
  const job = await bookingQueue.add('send-cancellation', data, {
    priority: 2, // Slightly lower priority than confirmation
  });
  console.log(`📬 [BookingQueue] Added cancellation job ${job.id} for booking ${data.bookingId}`);
  return job;
};
