/**
 * Cleanup Worker — Consumer (Section 6)
 *
 * Processes cleanup jobs from the 'cleanup-queue'.
 * Triggered by cron schedules defined in cleanupQueue.js.
 *
 * Jobs handled:
 *   • expire-stale-locks      — release Redis seat locks that have exceeded TTL
 *   • expire-pending-bookings — cancel DB bookings stuck in PENDING state
 *
 * Why is this important?
 *   In normal flow:
 *     - Redis TTL auto-expires the seat_lock key after 5 minutes
 *     - The DB booking has expires_at set to 5 minutes from creation
 *
 *   Edge cases this worker handles:
 *     1. Redis restart wipes all keys → orphaned locks need DB reconciliation
 *     2. App crash mid-booking → DB has PENDING booking, Redis has no lock
 *     3. Clock skew → some locks may survive slightly past their TTL
 *
 *   The worker queries the DB directly:
 *     - Find PENDING bookings where expires_at < NOW()
 *     - Set them to FAILED status
 *     - Set their show_seats back to 'available'
 *     - Delete any lingering Redis locks
 *
 * concurrency: 1 → Only ONE cleanup job runs at a time (prevent race conditions)
 */

import { Worker } from 'bullmq';
import dotenv from 'dotenv';
import { query } from '../config/db.js';
import redis from '../config/redis.js';
import { redisConnection } from '../config/redis.js';

dotenv.config();

// ─── Job Handlers ─────────────────────────────────────────────────────────────

/**
 * Expire stale seat locks.
 *
 * Finds all Redis seat_lock keys and removes ones where the associated
 * DB seat is no longer in a pending/locked state (i.e., the lock was
 * never cleaned up via normal flow).
 *
 * In practice, Redis TTL handles 99% of cases automatically.
 * This is a belt-and-suspenders safety sweep.
 */
const expireStaleLocksJob = async (job) => {
  console.log(`🔍 [CleanupWorker] Running expire-stale-locks sweep...`);

  // Find all seats that are 'locked' in the DB but whose Redis lock has expired
  const result = await query(`
    SELECT ss.id AS show_seat_id, ss.show_id, ss.seat_id
    FROM show_seats ss
    WHERE ss.status = 'locked'
      AND ss.locked_at < NOW() - INTERVAL '${process.env.SEAT_LOCK_TTL_SECONDS || 300} seconds'
  `);

  const staleSeatIds = result.rows;

  if (staleSeatIds.length === 0) {
    console.log(`✅ [CleanupWorker] No stale locks found`);
    return { cleaned: 0 };
  }

  console.log(`⚠️  [CleanupWorker] Found ${staleSeatIds.length} stale seat locks — releasing...`);

  // Release each stale lock
  for (const seat of staleSeatIds) {
    // 1. Update the DB seat back to 'available'
    await query(
      `UPDATE show_seats
       SET status = 'available', locked_by = NULL, locked_at = NULL, version = version + 1
       WHERE id = $1 AND status = 'locked'`,
      [seat.show_seat_id]
    );

    // 2. Delete the Redis lock key (may already be gone — that's fine)
    const lockKey = `seat_lock:${seat.show_id}:${seat.show_seat_id}`;
    await redis.del(lockKey);
  }

  console.log(`✅ [CleanupWorker] Released ${staleSeatIds.length} stale locks`);
  return { cleaned: staleSeatIds.length };
};

/**
 * Expire pending bookings that exceeded their payment window.
 *
 * Flow:
 *   1. Find bookings WHERE status = 'pending' AND expires_at < NOW()
 *   2. Set booking status → 'failed'
 *   3. Set all associated show_seats → 'available'
 *   4. Delete Redis seat lock keys for those seats
 *
 * This ensures seats are freed even if the user closed the browser
 * or the payment gateway never responded.
 */
const expirePendingBookingsJob = async (job) => {
  console.log(`🔍 [CleanupWorker] Running expire-pending-bookings sweep...`);

  // Find expired pending bookings
  const expiredBookings = await query(`
    SELECT id, user_id
    FROM bookings
    WHERE status = 'pending'
      AND expires_at IS NOT NULL
      AND expires_at < NOW()
  `);

  if (expiredBookings.rows.length === 0) {
    console.log(`✅ [CleanupWorker] No expired pending bookings found`);
    return { expired: 0 };
  }

  console.log(`⚠️  [CleanupWorker] Found ${expiredBookings.rows.length} expired pending bookings — cancelling...`);

  for (const booking of expiredBookings.rows) {
    // 1. Get all seats for this booking
    const seatsResult = await query(
      `SELECT show_id, show_seat_id FROM booking_seats WHERE booking_id = $1`,
      [booking.id]
    );

    // 2. Mark booking as failed
    await query(
      `UPDATE bookings SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status = 'pending'`,
      [booking.id]
    );

    // 3. Release seats back to available
    for (const seat of seatsResult.rows) {
      await query(
        `UPDATE show_seats
         SET status = 'available', locked_by = NULL, locked_at = NULL, version = version + 1
         WHERE id = $1 AND status IN ('locked', 'pending')`,
        [seat.show_seat_id]
      );

      // 4. Delete Redis lock key
      const lockKey = `seat_lock:${seat.show_id}:${seat.show_seat_id}`;
      await redis.del(lockKey);
    }

    console.log(`   ↳ Expired booking ${booking.id} — released ${seatsResult.rows.length} seats`);
  }

  console.log(`✅ [CleanupWorker] Expired ${expiredBookings.rows.length} pending bookings`);
  return { expired: expiredBookings.rows.length };
};

// ─── Worker Definition ────────────────────────────────────────────────────────

const cleanupWorker = new Worker(
  'cleanup-queue',
  async (job) => {
    switch (job.name) {
      case 'expire-stale-locks':
        return await expireStaleLocksJob(job);

      case 'expire-pending-bookings':
        return await expirePendingBookingsJob(job);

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
