/**
 * Movie Controller — HTTP Layer
 * 
 * Handles HTTP request/response for movie endpoints.
 * Thin layer: extracts params → calls service → sends response.
 * 
 * Endpoints:
 *   GET    /api/movies          → listMovies   (public, paginated)
 *   GET    /api/movies/:id      → getMovie     (public)
 *   POST   /api/movies          → createMovie  (admin)
 *   PUT    /api/movies/:id      → updateMovie  (admin)
 *   DELETE /api/movies/:id      → deleteMovie  (admin, soft delete)
 */

import {
  listMovies,
  getMovieById,
  createMovie,
  updateMovie,
  deleteMovie,
} from '../services/movieService.js';
import { sendSuccess } from '../utils/responseHelper.js';

/**
 * GET /api/movies
 * 
 * List movies with pagination, filtering, search, and sorting.
 * All query params are optional — defaults apply if not provided.
 * 
 * Query params: ?page=1&limit=10&genre=action&language=english&search=avengers&sort=release_date&order=desc
 */
export const list = async (req, res, next) => {
  try {
    const { page, limit, genre, language, search, sort, order } = req.query;

    const result = await listMovies({ page, limit, genre, language, search, sort, order });

    sendSuccess(res, 200, 'Movies retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/movies/:id
 * 
 * Get a single movie's full details.
 */
export const get = async (req, res, next) => {
  try {
    const movie = await getMovieById(req.params.id);

    sendSuccess(res, 200, 'Movie retrieved successfully', { movie });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/movies
 * 
 * Create a new movie (admin only).
 * Request body: { title, description, duration_minutes, genre, language, rating, poster_url?, release_date? }
 */
export const create = async (req, res, next) => {
  try {
    const movie = await createMovie(req.body);

    sendSuccess(res, 201, 'Movie created successfully', { movie });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/movies/:id
 * 
 * Update a movie (admin only).
 * Only sends fields that need updating — dynamic UPDATE query.
 */
export const update = async (req, res, next) => {
  try {
    const movie = await updateMovie(req.params.id, req.body);

    sendSuccess(res, 200, 'Movie updated successfully', { movie });
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/movies/:id
 * 
 * Soft-delete a movie (admin only).
 * Sets is_active = false — preserves referential integrity.
 */
export const remove = async (req, res, next) => {
  try {
    const movie = await deleteMovie(req.params.id);

    sendSuccess(res, 200, 'Movie deactivated successfully', { movie });
  } catch (err) {
    next(err);
  }
};
