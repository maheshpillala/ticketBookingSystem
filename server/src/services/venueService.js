/**
 * Venue Service — Business Logic Layer (Updated: Section 5 — Caching)
 * 
 * Handles all venue-related business logic:
 * - List cities (dropdown for city selection)
 * - List venues in a city (with screen counts)
 * - Get screens for a venue (with seat counts)
 * - Create a venue (admin)
 * - Create a screen with auto-generated seats (admin)
 * 
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  Section 5 Changes — Redis Caching                             │
 * │                                                                 │
 * │  listCities: TTL 1 hour                                        │
 * │    Cache key: cities:all                                       │
 * │    Cities almost never change — long TTL is safe.              │
 * │                                                                 │
 * │  listVenues: TTL 5 minutes                                     │
 * │    Cache key: venues:list:{cityId}                             │
 * │    Venues change infrequently but more often than cities.      │
 * │                                                                 │
 * │  createVenue/createScreen: Invalidate venue + city caches      │
 * └─────────────────────────────────────────────────────────────────┘
 * 
 * Relationship hierarchy:
 *   City → Venue → Screen → Seats
 *   
 *   Example:
 *   Mumbai (City)
 *     └── PVR Phoenix (Venue, 5 screens)
 *           ├── Screen 1 (120 seats: A1-A12 VIP, B1-B12 VIP, C1-C12 Premium, ...)
 *           └── Screen 2 - IMAX (200 seats)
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
 * List all cities
 * 
 * 🔵 CACHED (Section 5): TTL 1 hour
 * Cache key: cities:all
 * Cities almost never change — this is the safest cache in the system.
 * 
 * Used for the city selector dropdown on the frontend.
 * 
 * @returns {Array} List of cities
 */
export const listCities = async () => {
  const cacheKey = CACHE_KEYS.cityList();

  return await cacheAside(cacheKey, CACHE_TTL.CITY_LIST, async () => {
    const result = await query(
      `SELECT id, name, state, created_at
       FROM cities
       ORDER BY name ASC`
    );

    return { cities: result.rows };
  });
};

/**
 * List venues in a specific city
 * 
 * 🔵 CACHED (Section 5): TTL 5 minutes
 * Cache key: venues:list:{cityId}
 * 
 * Includes the count of screens per venue (subquery).
 * Optionally filter by city_id.
 * 
 * @param {object} options - Filter options
 * @param {number} options.city_id - Filter by city ID
 * @returns {Array} List of venues with screen counts
 */
export const listVenues = async ({ city_id } = {}) => {
  const cacheKey = CACHE_KEYS.venueList(city_id);

  return await cacheAside(cacheKey, CACHE_TTL.VENUE_LIST, async () => {
    const conditions = [];
    const params = [];
    let paramIndex = 1;

    if (city_id) {
      conditions.push(`v.city_id = $${paramIndex++}`);
      params.push(city_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT v.id, v.name, v.address, v.total_screens, v.created_at,
              c.name AS city_name, c.state AS city_state,
              (SELECT COUNT(*) FROM screens s WHERE s.venue_id = v.id) AS actual_screen_count
       FROM venues v
       JOIN cities c ON c.id = v.city_id
       ${whereClause}
       ORDER BY v.name ASC`,
      params
    );

    return { venues: result.rows };
  });
};

/**
 * Get all screens for a venue, with seat type breakdown
 * 
 * Shows how many regular/premium/vip seats each screen has.
 * This is used when an admin is setting up shows.
 * Not cached — low traffic endpoint (admin-only).
 * 
 * @param {number} venueId - Venue ID
 * @returns {object} { venue, screens }
 * @throws {AppError} 404 if venue not found
 */
export const getVenueScreens = async (venueId) => {
  // Verify venue exists
  const venueResult = await query(
    `SELECT v.id, v.name, v.address, v.total_screens,
            c.name AS city_name, c.state AS city_state
     FROM venues v
     JOIN cities c ON c.id = v.city_id
     WHERE v.id = $1`,
    [venueId]
  );

  if (venueResult.rows.length === 0) {
    throw new AppError('Venue not found.', 404);
  }

  // Get screens with seat breakdown
  const screensResult = await query(
    `SELECT s.id, s.name, s.total_seats,
            COUNT(CASE WHEN se.seat_type = 'regular' THEN 1 END) AS regular_seats,
            COUNT(CASE WHEN se.seat_type = 'premium' THEN 1 END) AS premium_seats,
            COUNT(CASE WHEN se.seat_type = 'vip' THEN 1 END) AS vip_seats
     FROM screens s
     LEFT JOIN seats se ON se.screen_id = s.id
     WHERE s.venue_id = $1
     GROUP BY s.id, s.name, s.total_seats
     ORDER BY s.name ASC`,
    [venueId]
  );

  return {
    venue: venueResult.rows[0],
    screens: screensResult.rows,
  };
};

/**
 * Create a new venue (admin only)
 * 
 * 🗑️ INVALIDATES (Section 5):
 *   - `venues:list:*` (all venue list caches — new venue appears in listings)
 * 
 * @param {object} venueData - Venue fields
 * @returns {object} Created venue record
 * @throws {AppError} 400 if city doesn't exist
 */
export const createVenue = async ({ name, city_id, address, total_screens }) => {
  // Verify city exists
  const cityResult = await query('SELECT id FROM cities WHERE id = $1', [city_id]);
  if (cityResult.rows.length === 0) {
    throw new AppError('City not found. Please provide a valid city_id.', 400);
  }

  const result = await query(
    `INSERT INTO venues (name, city_id, address, total_screens)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, city_id, address, total_screens, created_at, updated_at`,
    [name, city_id, address || null, total_screens || 1]
  );

  // ─── Invalidate venue list caches ───
  await invalidatePattern('venues:list:*');

  return result.rows[0];
};

/**
 * Create a screen with auto-generated seats (admin only)
 * 
 * Automatically generates seats in a grid layout:
 *   Rows A-B → VIP
 *   Rows C-D → Premium
 *   Rows E+ → Regular
 * 
 * Uses a DB transaction to ensure atomicity:
 * either all seats are created, or none are.
 * 
 * 🗑️ INVALIDATES (Section 5):
 *   - `venues:list:*` (screen count changes in venue listing)
 * 
 * @param {object} data - { venue_id, name, total_seats, seats_per_row? }
 * @returns {object} Created screen with seat summary
 * @throws {AppError} 400 if venue doesn't exist
 */
export const createScreen = async ({ venue_id, name, total_seats, seats_per_row = 12 }) => {
  // Verify venue exists
  const venueResult = await query('SELECT id FROM venues WHERE id = $1', [venue_id]);
  if (venueResult.rows.length === 0) {
    throw new AppError('Venue not found. Please provide a valid venue_id.', 400);
  }

  const client = await getClient();

  try {
    await client.query('BEGIN');

    // 1. Create the screen
    const screenResult = await client.query(
      `INSERT INTO screens (venue_id, name, total_seats)
       VALUES ($1, $2, $3)
       RETURNING id, venue_id, name, total_seats, created_at`,
      [venue_id, name, total_seats]
    );

    const screen = screenResult.rows[0];

    // 2. Auto-generate seats in a grid layout
    const rowLabels = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
    let seatsCreated = 0;

    for (const rowLabel of rowLabels) {
      if (seatsCreated >= total_seats) break;

      const seatsInThisRow = Math.min(seats_per_row, total_seats - seatsCreated);

      for (let seatNum = 1; seatNum <= seatsInThisRow; seatNum++) {
        // First 2 rows = VIP, next 2 = Premium, rest = Regular
        const rowIndex = rowLabels.indexOf(rowLabel);
        let seatType = 'regular';
        if (rowIndex < 2) seatType = 'vip';
        else if (rowIndex < 4) seatType = 'premium';

        await client.query(
          `INSERT INTO seats (screen_id, row_label, seat_number, seat_type)
           VALUES ($1, $2, $3, $4)`,
          [screen.id, rowLabel, seatNum, seatType]
        );

        seatsCreated++;
      }
    }

    await client.query('COMMIT');

    // ─── Invalidate venue list caches (screen count changed) ───
    await invalidatePattern('venues:list:*');

    return {
      ...screen,
      seats_created: seatsCreated,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};
