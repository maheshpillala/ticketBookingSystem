/**
 * Booking Worker — Consumer (Section 6)
 *
 * Runs as a background process that consumes jobs from the 'booking-queue'.
 * Handles email notification jobs for booking confirmations and cancellations.
 *
 * How to run this worker:
 *   node src/jobs/bookingWorker.js
 *
 * In production, run this with PM2:
 *   pm2 start src/jobs/bookingWorker.js --name booking-worker
 *
 * Architecture note:
 *   This worker runs in a SEPARATE Node.js process from the API server.
 *   This means:
 *     • Worker crashes don't take down the API
 *     • You can scale workers independently (e.g., 3 API servers, 5 workers)
 *     • Workers can be deployed to different machines
 *
 * Email simulation:
 *   We use console.log to simulate emails (no real SMTP setup required).
 *   In production, replace with: Nodemailer + Mailtrap (free) or SendGrid.
 *
 * concurrency: 5 → process 5 email jobs in parallel (safe for I/O-bound tasks)
 */

import { Worker } from 'bullmq';
import dotenv from 'dotenv';
import { redisConnection } from '../config/redis.js';

dotenv.config();

// ─── Email Simulation Helpers ─────────────────────────────────────────────────

/**
 * Simulate sending a booking confirmation email.
 * Replace this body with Nodemailer in production:
 *   transporter.sendMail({ to, subject, html })
 *
 * @param {object} data - Job data from the queue
 */
const sendConfirmationEmail = async (data) => {
  const {
    bookingId,
    userEmail,
    userName,
    movieTitle,
    showTime,
    venueName,
    totalAmount,
    seats,
  } = data;

  // Simulate network delay of an SMTP call (100–300ms)
  await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 200));

  console.log('\n📧 ─── CONFIRMATION EMAIL ──────────────────────────────');
  console.log(`   To:       ${userEmail} (${userName || 'Valued Customer'})`);
  console.log(`   Subject:  ✅ Booking Confirmed — ${movieTitle}`);
  console.log(`   Body:`);
  console.log(`     Booking ID:  ${bookingId}`);
  console.log(`     Movie:       ${movieTitle}`);
  console.log(`     Show Time:   ${showTime}`);
  console.log(`     Venue:       ${venueName || 'N/A'}`);
  console.log(`     Seats:       ${Array.isArray(seats) ? seats.join(', ') : seats}`);
  console.log(`     Amount:      ₹${totalAmount}`);
  console.log('─────────────────────────────────────────────────────────\n');
};

/**
 * Simulate sending a booking cancellation email.
 *
 * @param {object} data - Job data from the queue
 */
const sendCancellationEmail = async (data) => {
  const { bookingId, userEmail, userName, movieTitle, refundAmount } = data;

  await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 200));

  console.log('\n❌ ─── CANCELLATION EMAIL ──────────────────────────────');
  console.log(`   To:       ${userEmail} (${userName || 'Valued Customer'})`);
  console.log(`   Subject:  ❌ Booking Cancelled — ${movieTitle}`);
  console.log(`   Body:`);
  console.log(`     Booking ID:  ${bookingId}`);
  console.log(`     Movie:       ${movieTitle}`);
  if (refundAmount > 0) {
    console.log(`     Refund:      ₹${refundAmount} (3–5 business days)`);
  } else {
    console.log(`     Refund:      No refund applicable`);
  }
  console.log('─────────────────────────────────────────────────────────\n');
};

// ─── Worker Definition ────────────────────────────────────────────────────────

const bookingWorker = new Worker(
  'booking-queue',
  async (job) => {
    console.log(`⚙️  [BookingWorker] Processing job ${job.id} — type: "${job.name}"`);

    switch (job.name) {
      case 'send-confirmation':
        await sendConfirmationEmail(job.data);
        break;

      case 'send-cancellation':
        await sendCancellationEmail(job.data);
        break;

      default:
        console.warn(`⚠️  [BookingWorker] Unknown job type: ${job.name}`);
    }
  },
  {
    connection: redisConnection,
    concurrency: 5, // Process up to 5 email jobs in parallel
  }
);

// ─── Event Listeners ──────────────────────────────────────────────────────────

bookingWorker.on('completed', (job) => {
  console.log(`✅ [BookingWorker] Job ${job.id} ("${job.name}") completed`);
});

bookingWorker.on('failed', (job, err) => {
  console.error(
    `❌ [BookingWorker] Job ${job?.id} ("${job?.name}") failed (attempt ${job?.attemptsMade}/${job?.opts?.attempts}): ${err.message}`
  );
  if (job?.attemptsMade >= job?.opts?.attempts) {
    console.warn(
      `🪦 [BookingWorker] Job ${job?.id} exhausted all retries → moved to failed state (DLQ)`
    );
  }
});

bookingWorker.on('error', (err) => {
  console.error('❌ [BookingWorker] Worker error:', err.message);
});

bookingWorker.on('stalled', (jobId) => {
  console.warn(`⚠️  [BookingWorker] Job ${jobId} stalled — will be retried`);
});

console.log('🚀 [BookingWorker] Started — listening on booking-queue (concurrency: 5)');

export default bookingWorker;
