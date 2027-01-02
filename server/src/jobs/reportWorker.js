/**
 * Report Worker — Consumer (Section 6)
 *
 * Processes daily report jobs from the 'report-queue'.
 * Runs once per day at 2:00 AM via cron schedule.
 *
 * Report contents:
 *   - Total bookings confirmed today
 *   - Total revenue collected today
 *   - Top 5 movies by bookings
 *   - Top 3 venues by bookings
 *
 * In production, this report would be:
 *   - Emailed to admins (via Nodemailer / SendGrid)
 *   - Posted to a Slack channel (via Slack Webhook)
 *   - Saved to S3 as a JSON/CSV file
 *   - Inserted into an analytics DB (e.g., BigQuery, ClickHouse)
 *
 * Here we query PostgreSQL and log a formatted report to console.
 * concurrency: 1 — reports should never run in parallel
 */

import { Worker } from 'bullmq';
import dotenv from 'dotenv';
import { reportQuery as query } from '../config/db.js';
import { redisConnection } from '../config/redis.js';

dotenv.config();

// ─── Report Generation ────────────────────────────────────────────────────────

/**
 * Generate the daily booking stats report.
 * Queries the DB for all confirmed bookings in the past 24 hours.
 */
const generateDailyReport = async () => {
  console.log('\n📊 [ReportWorker] Generating daily booking report...\n');

  // Total confirmed bookings and revenue for the last 24 hours
  const summaryResult = await query(`
    SELECT
      COUNT(*) AS total_bookings,
      COALESCE(SUM(total_amount), 0) AS total_revenue
    FROM bookings
    WHERE status = 'confirmed'
      AND booked_at >= NOW() - INTERVAL '24 hours'
  `);
  const summary = summaryResult.rows[0];

  // Top 5 movies by booking count (last 24 hours)
  const topMoviesResult = await query(`
    SELECT m.title, COUNT(b.id) AS booking_count
    FROM bookings b
    JOIN shows s ON s.id = b.show_id
    JOIN movies m ON m.id = s.movie_id
    WHERE b.status = 'confirmed'
      AND b.booked_at >= NOW() - INTERVAL '24 hours'
    GROUP BY m.title
    ORDER BY booking_count DESC
    LIMIT 5
  `);

  // Top 3 venues by booking count (last 24 hours)
  const topVenuesResult = await query(`
    SELECT v.name AS venue, COUNT(b.id) AS booking_count
    FROM bookings b
    JOIN shows s ON s.id = b.show_id
    JOIN screens sc ON sc.id = s.screen_id
    JOIN venues v ON v.id = sc.venue_id
    WHERE b.status = 'confirmed'
      AND b.booked_at >= NOW() - INTERVAL '24 hours'
    GROUP BY v.name
    ORDER BY booking_count DESC
    LIMIT 3
  `);

  // ── Print the report ──
  const reportDate = new Date().toISOString().slice(0, 10);
  console.log('📊 ═══════════════════════════════════════════════════════');
  console.log(`   DAILY BOOKING REPORT — ${reportDate}`);
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`   Total Confirmed Bookings : ${summary.total_bookings}`);
  console.log(`   Total Revenue            : ₹${parseFloat(summary.total_revenue).toFixed(2)}`);
  console.log('');
  console.log('   🎬 Top Movies:');
  topMoviesResult.rows.forEach((row, i) => {
    console.log(`      ${i + 1}. ${row.title} — ${row.booking_count} bookings`);
  });
  console.log('');
  console.log('   🏢 Top Venues:');
  topVenuesResult.rows.forEach((row, i) => {
    console.log(`      ${i + 1}. ${row.venue} — ${row.booking_count} bookings`);
  });
  console.log('═══════════════════════════════════════════════════════════\n');

  return {
    date: reportDate,
    totalBookings: parseInt(summary.total_bookings),
    totalRevenue: parseFloat(summary.total_revenue),
    topMovies: topMoviesResult.rows,
    topVenues: topVenuesResult.rows,
  };
};

// ─── Worker Definition ────────────────────────────────────────────────────────

const reportWorker = new Worker(
  'report-queue',
  async (job) => {
    switch (job.name) {
      case 'daily-report':
        return await generateDailyReport();

      default:
        console.warn(`⚠️  [ReportWorker] Unknown job type: ${job.name}`);
    }
  },
  {
    connection: redisConnection,
    concurrency: 1,
  },
);

// ─── Event Listeners ──────────────────────────────────────────────────────────

reportWorker.on('completed', (job, result) => {
  console.log(`✅ [ReportWorker] Daily report job ${job.id} completed`);
});

reportWorker.on('failed', (job, err) => {
  console.error(`❌ [ReportWorker] Job ${job?.id} failed: ${err.message}`);
});

reportWorker.on('error', (err) => {
  console.error('❌ [ReportWorker] Worker error:', err.message);
});

console.log('🚀 [ReportWorker] Started — listening on report-queue (concurrency: 1)');

export default reportWorker;
