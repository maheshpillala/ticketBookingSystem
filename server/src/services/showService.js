/**
 * Show Service — Business Logic Layer (Updated: Section 5 — Caching)
 * 
 * Handles all show-related business logic:
 * - Get shows for a movie (filterable by city + date)
 * - Get seat map for a show (the most frequently hit endpoint)
 * - Create a show with auto-generated show_seats (admin)
 * 
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  Section 5 Changes — Redis Caching                             │
 * │                                                                 │
 * │  getShowsForMovie: TTL 2 min                                   │
 * │    Cache key: shows:{movieId}:{cityId}:{date}                  │
 * │    Short TTL because new shows may be added frequently.        │
 * │                                                                 │
 * │  getShowSeatMap: TTL 30 seconds                                │
 * │    Cache key: seats:{showId}                                   │
 * │    Very short TTL because seats change on every lock/book.     │
 * │    This is the MOST CALLED endpoint — cache saves the most     │
 * │    DB load here. Even 30s prevents thundering herd.            │
 * │                                                                 │
 * │  createShow: Invalidates shows:{movieId}:*                     │
 * │    New show affects all show listings for that movie.           │
 * └─────────────────────────────────────────────────────────────────┘
 * 
 * The seat availability endpoint (GET /shows/:id/seats) is the
 * single most important API in the entire system:
 * - Every user viewing a show's seat map calls this
 * - It must return fast (target: < 50ms)
 * - Cache-aside with 30s TTL + invalidation on lock/book/release
 * 
 * Show Relationships:
 *   Movie ──┐
 *           ├── Show (movie + screen + time + prices)
 *   Screen ─┘        │
 *                     └── ShowSeats (one per seat, tracks availability)
 */

import { query, getClient } from '../config/db.js';
import AppError from '../utils/AppError.js';
import {
  cacheAside,
  cacheDel,
  invalidatePattern,
  CACHE_KEYS,
  CACHE_TTL,
} from '../utils/cache.js';

/**
 * Get shows for a specific movie
 * 
 * 🔵 CACHED (Section 5): TTL 2 minutes
 * Cache key: shows:{movieId}:{cityId}:{date}
 * Invalidated: on show create, movie update
 * 
 * Filterable by city_id and date for the "select show" page:
 *   GET /api/movies/:id/shows?city_id=1&date=2026-09-25
 * 
 * Returns shows grouped by venue for easy frontend rendering:
 * {
 *   "PVR Phoenix": [
 *     { show_time: "10:00", screen: "IMAX", prices: {...} },
 *     { show_time: "14:00", screen: "Screen 1", prices: {...} }
 *   ],
 *   "INOX Nariman Point": [...]
 * }
 * 
 * @param {number} movieId - Movie ID
 * @param {object} options - Filter options
 * @param {number} options.city_id - Filter by city
 * @param {string} options.date - Filter by date (YYYY-MM-DD)
 * @returns {object} { movie, shows, venues_grouped }
 * @throws {AppError} 404 if movie not found
 */
export const getShowsForMovie = async (movieId, { city_id, date } = {}) => {
  const cacheKey = CACHE_KEYS.showList(movieId, { city_id, date });

  return await cacheAside(cacheKey, CACHE_TTL.SHOW_LIST, async () => {
    // Verify movie exists
    const movieResult = await query(
      `SELECT id, title, duration_minutes, genre, language, rating, poster_url
       FROM movies WHERE id = $1`,
      [movieId]
    );

    if (movieResult.rows.length === 0) {
      throw new AppError('Movie not found.', 404);
    }

    // Build dynamic filters
    const conditions = ['sh.movie_id = $1', 'sh.is_active = true', 'sh.show_time > NOW()'];
    const params = [movieId];
    let paramIndex = 2;

    if (city_id) {
      conditions.push(`v.city_id = $${paramIndex++}`);
      params.push(city_id);
    }

    if (date) {
      // Filter shows on a specific date (comparing just the date part of show_time)
      conditions.push(`DATE(sh.show_time) = $${paramIndex++}`);
      params.push(date);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const showsResult = await query(
      `SELECT sh.id, sh.show_time, sh.price_regular, sh.price_premium, sh.price_vip,
              sc.id AS screen_id, sc.name AS screen_name, sc.total_seats,
              v.id AS venue_id, v.name AS venue_name, v.address AS venue_address,
              c.name AS city_name,
              (SELECT COUNT(*) FROM show_seats ss WHERE ss.show_id = sh.id AND ss.status = 'available') AS available_seats
       FROM shows sh
       JOIN screens sc ON sc.id = sh.screen_id
       JOIN venues v ON v.id = sc.venue_id
       JOIN cities c ON c.id = v.city_id
       ${whereClause}
       ORDER BY v.name ASC, sh.show_time ASC`,
      params
    );

    // Group shows by venue for frontend convenience
    const venuesGrouped = {};
    for (const show of showsResult.rows) {
      const venueName = show.venue_name;
      if (!venuesGrouped[venueName]) {
        venuesGrouped[venueName] = {
          venue_id: show.venue_id,
          venue_name: show.venue_name,
          venue_address: show.venue_address,
          city_name: show.city_name,
          shows: [],
        };
      }
      venuesGrouped[venueName].shows.push({
        id: show.id,
        show_time: show.show_time,
        screen_id: show.screen_id,
        screen_name: show.screen_name,
        total_seats: show.total_seats,
        available_seats: parseInt(show.available_seats),
        prices: {
          regular: show.price_regular,
          premium: show.price_premium,
          vip: show.price_vip,
        },
      });
    }

    return {
      movie: movieResult.rows[0],
      total_shows: showsResult.rows.length,
      venues: Object.values(venuesGrouped),
    };
  });
};

/**
 * Get seat map for a specific show
 * 
 * 🔵 CACHED (Section 5): TTL 30 seconds
 * Cache key: seats:{showId}
 * 
 * This is the MOST CRITICAL endpoint for performance:
 * - Called every time a user views the seat selection page
 * - Must return the full seat grid with availability status
 * - 30s TTL + explicit invalidation on lock/book/release
 * - In Section 6, WebSocket pushes real-time updates too
 * 
 * Why 30s and not longer?
 *   - Seats change frequently (locks every few seconds during peak)
 *   - But even 30s prevents 100 concurrent users from hitting DB 100 times
 *   - They all get the same cached response (thundering herd prevention)
 *   - Explicit invalidation in bookingService ensures consistency on writes
 * 
 * Returns seats grouped by row for grid rendering:
 * {
 *   "A": [{ seat_number: 1, type: "vip", status: "available" }, ...],
 *   "B": [{ seat_number: 1, type: "vip", status: "locked" }, ...],
 *   ...
 * }
 * 
 * @param {number} showId - Show ID
 * @returns {object} { show, seat_map, summary }
 * @throws {AppError} 404 if show not found
 */
export const getShowSeatMap = async (showId) => {
  const cacheKey = CACHE_KEYS.seatMap(showId);

  return await cacheAside(cacheKey, CACHE_TTL.SEAT_MAP, async () => {
    // Get show details with movie and screen info
    const showResult = await query(
      `SELECT sh.id, sh.show_time, sh.price_regular, sh.price_premium, sh.price_vip,
              m.id AS movie_id, m.title AS movie_title, m.duration_minutes,
              sc.id AS screen_id, sc.name AS screen_name, sc.total_seats,
              v.name AS venue_name
       FROM shows sh
       JOIN movies m ON m.id = sh.movie_id
       JOIN screens sc ON sc.id = sh.screen_id
       JOIN venues v ON v.id = sc.venue_id
       WHERE sh.id = $1`,
      [showId]
    );

    if (showResult.rows.length === 0) {
      throw new AppError('Show not found.', 404);
    }

    // Get all seats with their show_seat status
    // LEFT JOIN ensures we get seats even if show_seats entries are missing
    const seatsResult = await query(
      `SELECT s.id AS seat_id, s.row_label, s.seat_number, s.seat_type,
              ss.id AS show_seat_id, ss.status, ss.locked_by, ss.locked_at
       FROM seats s
       LEFT JOIN show_seats ss ON ss.seat_id = s.id AND ss.show_id = $1
       WHERE s.screen_id = $2
       ORDER BY s.row_label ASC, s.seat_number ASC`,
      [showId, showResult.rows[0].screen_id]
    );

    // Group seats by row for grid rendering
    const seatMap = {};
    let availableCount = 0;
    let lockedCount = 0;
    let bookedCount = 0;

    for (const seat of seatsResult.rows) {
      if (!seatMap[seat.row_label]) {
        seatMap[seat.row_label] = [];
      }

      const status = seat.status || 'available';
      if (status === 'available') availableCount++;
      else if (status === 'locked') lockedCount++;
      else if (status === 'booked') bookedCount++;

      seatMap[seat.row_label].push({
        seat_id: seat.seat_id,
        show_seat_id: seat.show_seat_id,
        seat_number: seat.seat_number,
        seat_type: seat.seat_type,
        status,
        // Don't expose locked_by user ID to non-admins for privacy
      });
    }

    const show = showResult.rows[0];

    return {
      show: {
        id: show.id,
        show_time: show.show_time,
        movie_id: show.movie_id,
        movie_title: show.movie_title,
        duration_minutes: show.duration_minutes,
        screen_id: show.screen_id,
        screen_name: show.screen_name,
        venue_name: show.venue_name,
        prices: {
          regular: show.price_regular,
          premium: show.price_premium,
          vip: show.price_vip,
        },
      },
      seat_map: seatMap,
      summary: {
        total: seatsResult.rows.length,
        available: availableCount,
        locked: lockedCount,
        booked: bookedCount,
      },
    };
  });
};

/**
 * Create a new show (admin only)
 * 
 * When a show is created, we also need to create show_seats entries
 * for every seat in the screen (all start as 'available').
 * 
 * This is done in a transaction:
 * BEGIN → INSERT show → INSERT show_seats for all screen seats → COMMIT
 * 
 * 🗑️ INVALIDATES (Section 5):
 *   - `shows:{movieId}:*` (all show listings for this movie)
 *   - Show listings might be cached for multiple city/date combos
 * 
 * @param {object} showData - Show fields
 * @returns {object} Created show with seat count
 * @throws {AppError} 400 if movie or screen doesn't exist
 * @throws {AppError} 409 if a show already exists at that screen + time
 */
export const createShow = async ({ movie_id, screen_id, show_time, price_regular, price_premium, price_vip }) => {
  // Verify movie exists and is active
  const movieResult = await query(
    'SELECT id, title FROM movies WHERE id = $1 AND is_active = true',
    [movie_id]
  );
  if (movieResult.rows.length === 0) {
    throw new AppError('Movie not found or is inactive.', 400);
  }

  // Verify screen exists
  const screenResult = await query(
    'SELECT id, venue_id, name FROM screens WHERE id = $1',
    [screen_id]
  );
  if (screenResult.rows.length === 0) {
    throw new AppError('Screen not found.', 400);
  }

  // Check for scheduling conflicts (same screen, same time)
  const conflictResult = await query(
    'SELECT id FROM shows WHERE screen_id = $1 AND show_time = $2',
    [screen_id, show_time]
  );
  if (conflictResult.rows.length > 0) {
    throw new AppError('A show is already scheduled at this screen and time.', 409);
  }

  const client = await getClient();

  try {
    await client.query('BEGIN');

    // 1. Create the show
    const showResult = await client.query(
      `INSERT INTO shows (movie_id, screen_id, show_time, price_regular, price_premium, price_vip)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, movie_id, screen_id, show_time, price_regular, price_premium, price_vip, is_active, created_at`,
      [movie_id, screen_id, show_time, price_regular, price_premium, price_vip]
    );

    const show = showResult.rows[0];

    // 2. Create show_seats for every seat in the screen
    // Bulk insert using a subquery — much faster than individual INSERTs
    const insertResult = await client.query(
      `INSERT INTO show_seats (show_id, seat_id, status, version)
       SELECT $1, s.id, 'available', 0
       FROM seats s
       WHERE s.screen_id = $2`,
      [show.id, screen_id]
    );

    await client.query('COMMIT');

    // ─── Invalidate show list caches for this movie ───
    await invalidatePattern(`shows:${movie_id}:*`);

    return {
      ...show,
      movie_title: movieResult.rows[0].title,
      screen_name: screenResult.rows[0].name,
      seats_created: insertResult.rowCount,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};
