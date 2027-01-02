/**
 * Movie Service — Business Logic Layer (Updated: Section 5 — Caching)
 *
 * Contains all movie-related business logic:
 * - List movies with pagination, filtering, search, sorting
 * - Get movie details by ID
 * - Create a new movie (admin)
 * - Update a movie (admin)
 * - Soft-delete a movie (admin) — sets is_active = false
 *
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  Section 5 Changes — Redis Caching                             │
 * │                                                                 │
 * │  READ endpoints (listMovies, getMovieById):                    │
 * │    → Cache-aside pattern. Check Redis first, fall back to DB.  │
 * │    → listMovies cache key includes ALL query params to avoid   │
 * │      returning wrong results for different filters.            │
 * │                                                                 │
 * │  WRITE endpoints (create, update, delete):                     │
 * │    → Invalidate all 'movies:*' cache keys after mutation.      │
 * │    → Pattern invalidation clears list caches + detail cache.   │
 * │    → This is "invalidate on write" — the simplest strategy     │
 * │      that guarantees consistency.                               │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Pagination Strategy:
 * ┌─────────────────────────────────────────────────────────────┐
 * │  Offset-based (default):                                    │
 * │  ?page=1&limit=10 → OFFSET 0, LIMIT 10                    │
 * │  Simple, good for < 100K rows. Used here.                  │
 * │                                                             │
 * │  Cursor-based (for scale):                                  │
 * │  ?cursor=eyJpZCI6MTB9&limit=10 → WHERE id > 10 LIMIT 10   │
 * │  Better for large datasets — no OFFSET skip overhead.       │
 * │  We'd implement this in Section 5 (caching/optimization).  │
 * └─────────────────────────────────────────────────────────────┘
 *
 * Filtering: genre, language, is_active — done with parameterized WHERE clauses.
 * Search: PostgreSQL ILIKE for case-insensitive title search.
 * Sorting: Whitelist of allowed columns to prevent SQL injection.
 */

import { query, auditedWrite } from '../config/db.js';
import AppError from '../utils/AppError.js';
import { cacheAside, cacheDel, invalidatePattern, CACHE_KEYS, CACHE_TTL } from '../utils/cache.js';

// Whitelist of columns allowed for sorting — prevents SQL injection via ORDER BY
const ALLOWED_SORT_FIELDS = [
  'title',
  'release_date',
  'duration_minutes',
  'genre',
  'language',
  'created_at',
];
const ALLOWED_SORT_ORDERS = ['asc', 'desc'];

/**
 * List movies with pagination, filtering, search, and sorting
 *
 * 🔵 CACHED (Section 5): Cache key includes all query params
 * TTL: 5 minutes — movie lists don't change frequently
 * Invalidated: on movie create/update/delete
 *
 * @param {object} options - Query parameters
 * @param {number} options.page - Page number (1-indexed)
 * @param {number} options.limit - Items per page (max 50)
 * @param {string} options.genre - Filter by genre
 * @param {string} options.language - Filter by language
 * @param {string} options.search - Search in title (ILIKE)
 * @param {string} options.sort - Column to sort by
 * @param {string} options.order - Sort direction (asc/desc)
 * @returns {object} { movies, pagination }
 */
export const listMovies = async ({
  page = 1,
  limit = 10,
  genre,
  language,
  search,
  sort = 'release_date',
  order = 'desc',
}) => {
  // Sanitize pagination params
  page = Math.max(1, parseInt(page) || 1);
  limit = Math.min(50, Math.max(1, parseInt(limit) || 10));

  // Sanitize sort params (whitelist check prevents SQL injection)
  sort = ALLOWED_SORT_FIELDS.includes(sort) ? sort : 'release_date';
  order = ALLOWED_SORT_ORDERS.includes(order?.toLowerCase()) ? order.toLowerCase() : 'desc';

  // ─── Cache-aside: check Redis before hitting DB ───
  const cacheKey = CACHE_KEYS.movieList({ page, limit, genre, language, search, sort, order });

  return await cacheAside(cacheKey, CACHE_TTL.MOVIE_LIST, async () => {
    const offset = (page - 1) * limit;

    // Build dynamic WHERE clause
    const conditions = ['is_active = true'];
    const params = [];
    let paramIndex = 1;

    if (genre) {
      conditions.push(`LOWER(genre) = LOWER($${paramIndex++})`);
      params.push(genre);
    }

    if (language) {
      conditions.push(`LOWER(language) = LOWER($${paramIndex++})`);
      params.push(language);
    }

    if (search) {
      // ILIKE = case-insensitive LIKE. '%search%' matches anywhere in title.
      // For production, use PostgreSQL full-text search (ts_vector) or Elasticsearch.
      conditions.push(`title ILIKE $${paramIndex++}`);
      params.push(`%${search}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // Count total matching rows (for pagination metadata)
    const countResult = await query(`SELECT COUNT(*) FROM movies ${whereClause}`, params);
    const total = parseInt(countResult.rows[0].count);

    // Fetch paginated results
    // Note: sort and order are whitelisted, NOT user-supplied directly → safe to interpolate
    const moviesResult = await query(
      `SELECT id, title, description, duration_minutes, genre, language, rating,
              poster_url, release_date, is_active, created_at, updated_at
       FROM movies
       ${whereClause}
       ORDER BY ${sort} ${order}
       LIMIT $${paramIndex++} OFFSET $${paramIndex++}`,
      [...params, limit, offset],
    );

    return {
      movies: moviesResult.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
    };
  });
};

/**
 * Get a single movie by ID
 *
 * 🔵 CACHED (Section 5): Cache key = `movie:{id}`
 * TTL: 10 minutes — individual movie details rarely change
 * Invalidated: on movie update/delete
 *
 * @param {number} id - Movie ID
 * @returns {object} Movie record
 * @throws {AppError} 404 if movie not found
 */
export const getMovieById = async (id) => {
  const cacheKey = CACHE_KEYS.movieDetail(id);

  return await cacheAside(cacheKey, CACHE_TTL.MOVIE_DETAIL, async () => {
    const result = await query(
      `SELECT id, title, description, duration_minutes, genre, language, rating,
              poster_url, release_date, is_active, created_at, updated_at
       FROM movies
       WHERE id = $1`,
      [id],
    );

    if (result.rows.length === 0) {
      throw new AppError('Movie not found.', 404);
    }

    return result.rows[0];
  });
};

/**
 * Create a new movie (admin only)
 *
 * 🗑️ INVALIDATES (Section 5): All movie list caches (`movies:list:*`)
 * Reason: A new movie affects all list queries (different pages, filters, etc.)
 * We don't invalidate individual movie caches since this is a new movie.
 *
 * @param {object} movieData - Movie fields
 * @returns {object} Created movie record
 */
export const createMovie = async ({
  title,
  description,
  duration_minutes,
  genre,
  language,
  rating,
  poster_url,
  release_date,
}) => {
  const result = await auditedWrite(
    `INSERT INTO movies (title, description, duration_minutes, genre, language, rating, poster_url, release_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, title, description, duration_minutes, genre, language, rating,
               poster_url, release_date, is_active, created_at, updated_at`,
    [
      title,
      description,
      duration_minutes,
      genre,
      language,
      rating,
      poster_url || null,
      release_date || null,
    ],
  );

  // ─── Invalidate movie list caches ───
  await invalidatePattern('movies:list:*');

  return result.rows[0];
};

/**
 * Update a movie (admin only)
 *
 * Dynamic UPDATE — only updates fields that are provided.
 * This prevents accidentally nulling out fields the client didn't send.
 *
 * 🗑️ INVALIDATES (Section 5):
 *   - `movie:{id}` (the specific movie's detail cache)
 *   - `movies:list:*` (all list caches — title/genre change affects filtering)
 *   - `shows:{movieId}:*` (show lists that include movie title)
 *
 * @param {number} id - Movie ID
 * @param {object} updates - Fields to update
 * @returns {object} Updated movie record
 * @throws {AppError} 404 if movie not found
 */
export const updateMovie = async (id, updates) => {
  const allowedFields = [
    'title',
    'description',
    'duration_minutes',
    'genre',
    'language',
    'rating',
    'poster_url',
    'release_date',
    'is_active',
  ];
  const fields = [];
  const values = [];
  let paramIndex = 1;

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      fields.push(`${field} = $${paramIndex++}`);
      values.push(updates[field]);
    }
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update.', 400);
  }

  // Always update the updated_at timestamp
  fields.push(`updated_at = NOW()`);
  values.push(id);

  const result = await auditedWrite(
    `UPDATE movies SET ${fields.join(', ')} WHERE id = $${paramIndex}
     RETURNING id, title, description, duration_minutes, genre, language, rating,
               poster_url, release_date, is_active, created_at, updated_at`,
    values,
  );

  if (result.rows.length === 0) {
    throw new AppError('Movie not found.', 404);
  }

  // ─── Invalidate caches ───
  await cacheDel(CACHE_KEYS.movieDetail(id)); // This specific movie
  await invalidatePattern('movies:list:*'); // All movie lists
  await invalidatePattern(`shows:${id}:*`); // Shows that reference this movie

  return result.rows[0];
};

/**
 * Soft-delete a movie (admin only)
 *
 * Sets is_active = false instead of actually deleting the row.
 * This preserves referential integrity (shows reference movies)
 * and allows recovery.
 *
 * 🗑️ INVALIDATES (Section 5):
 *   - `movie:{id}` (detail cache for this movie)
 *   - `movies:list:*` (all list caches — movie disappears from active lists)
 *
 * @param {number} id - Movie ID
 * @returns {object} Deactivated movie record
 * @throws {AppError} 404 if movie not found
 */
export const deleteMovie = async (id) => {
  const result = await auditedWrite(
    `UPDATE movies SET is_active = false, updated_at = NOW() WHERE id = $1
     RETURNING id, title, is_active, updated_at`,
    [id],
  );

  if (result.rows.length === 0) {
    throw new AppError('Movie not found.', 404);
  }

  // ─── Invalidate caches ───
  await cacheDel(CACHE_KEYS.movieDetail(id));
  await invalidatePattern('movies:list:*');

  return result.rows[0];
};
