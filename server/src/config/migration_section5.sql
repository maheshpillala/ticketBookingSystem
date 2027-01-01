-- ============================================================
-- Section 5 — Performance Optimization: Compound Indexes
-- ============================================================
--
-- These compound indexes optimize the most frequent query patterns.
--
-- WHY compound indexes?
--   A compound index on (A, B) speeds up queries that filter by:
--     - A alone         ✅ (leftmost prefix rule)
--     - A AND B         ✅ (full index match)
--     - B alone         ❌ (need a separate index on B)
--
-- HOW to verify they work:
--   EXPLAIN ANALYZE SELECT ... FROM ... WHERE ...;
--   Look for "Index Scan" or "Index Only Scan" instead of "Seq Scan"
--
-- ============================================================

-- ─── Movies ─────────────────────────────────────────────────
-- Covers: GET /api/movies?genre=action&language=english (with is_active filter)
-- Query: WHERE is_active = true AND genre = ? AND language = ?
CREATE INDEX IF NOT EXISTS idx_movies_active_genre_language
  ON movies(is_active, genre, language);

-- Covers: GET /api/movies?search=pushpa (title search + active filter)
-- PostgreSQL can use this for ILIKE if combined with pg_trgm extension
CREATE INDEX IF NOT EXISTS idx_movies_active_title
  ON movies(is_active, title);

-- ─── Shows ──────────────────────────────────────────────────
-- Covers: GET /api/movies/:id/shows?date=2026-09-25
-- Query: WHERE movie_id = ? AND is_active = true AND DATE(show_time) = ?
-- The existing idx_shows_movie_time covers (movie_id, show_time)
-- This adds is_active to the compound for filtered queries
CREATE INDEX IF NOT EXISTS idx_shows_movie_active_time
  ON shows(movie_id, is_active, show_time);

-- ─── Show Seats ─────────────────────────────────────────────
-- Covers: Stale lock cleanup cron job
-- Query: WHERE status = 'locked' AND locked_at < NOW() - INTERVAL '5 minutes'
CREATE INDEX IF NOT EXISTS idx_show_seats_status_locked_at
  ON show_seats(status, locked_at)
  WHERE status = 'locked';  -- Partial index: only index locked rows

-- ─── Bookings ───────────────────────────────────────────────
-- Covers: Pending booking expiry cron job
-- Query: WHERE status = 'pending' AND expires_at < NOW()
CREATE INDEX IF NOT EXISTS idx_bookings_pending_expires
  ON bookings(status, expires_at)
  WHERE status = 'pending';  -- Partial index: only index pending bookings

-- Covers: GET /api/bookings/my-bookings (user's booking history)
-- Query: WHERE user_id = ? ORDER BY booked_at DESC
CREATE INDEX IF NOT EXISTS idx_bookings_user_booked_at
  ON bookings(user_id, booked_at DESC);

-- ─── Booking Seats ──────────────────────────────────────────
-- Covers: JOIN booking_seats ON booking_id (fetching seats for a booking)
CREATE INDEX IF NOT EXISTS idx_booking_seats_booking_id
  ON booking_seats(booking_id);

-- Covers: JOIN on show_seat_id (releasing seats when cancelling)
CREATE INDEX IF NOT EXISTS idx_booking_seats_show_seat_id
  ON booking_seats(show_seat_id);

-- ─── Screens ────────────────────────────────────────────────
-- Covers: Screens for a venue (used in show creation and venue details)
CREATE INDEX IF NOT EXISTS idx_screens_venue_id
  ON screens(venue_id);

-- ============================================================
-- VERIFY: Run these to confirm indexes are being used
-- ============================================================
--
-- EXPLAIN ANALYZE
-- SELECT * FROM movies WHERE is_active = true AND genre = 'Action'
-- ORDER BY release_date DESC LIMIT 10;
--
-- EXPLAIN ANALYZE
-- SELECT COUNT(*) FROM show_seats WHERE show_id = 1 AND status = 'available';
--
-- EXPLAIN ANALYZE
-- SELECT * FROM bookings WHERE user_id = 'some-uuid'
-- ORDER BY booked_at DESC LIMIT 10;
--
-- Look for:
--   ✅ "Index Scan using idx_..." → Index is being used
--   ✅ "Index Only Scan" → Even better, no table lookup needed
--   ❌ "Seq Scan" → Full table scan, index not being used
-- ============================================================
