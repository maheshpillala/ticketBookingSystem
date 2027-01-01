/**
 * Movie Routes — Route Definitions
 * 
 * Maps HTTP methods + paths to movie controller functions.
 * 
 * Public routes (no auth):
 *   GET /api/movies           → List movies (paginated, filterable)
 *   GET /api/movies/:id       → Get movie details
 * 
 * Admin routes (JWT + admin role):
 *   POST   /api/movies        → Create movie
 *   PUT    /api/movies/:id    → Update movie
 *   DELETE /api/movies/:id    → Soft-delete movie
 * 
 * Note: GET /api/movies/:id/shows is defined in showRoutes.js
 *       because it's conceptually a "show" query that happens to
 *       be scoped by movie ID.
 */

import { Router } from 'express';
import {
  list,
  get,
  create,
  update,
  remove,
} from '../controllers/movieController.js';
import { verifyToken, authorize } from '../middleware/auth.js';
import {
  createMovieValidation,
  updateMovieValidation,
  idParamValidation,
  handleValidationErrors,
} from '../middleware/section3Validators.js';

const router = Router();

// ─── Public Routes ───

/**
 * GET /api/movies
 * List movies with pagination, filtering, search, sorting
 * Query: ?page=1&limit=10&genre=action&language=english&search=avengers&sort=release_date&order=desc
 */
router.get('/', list);

/**
 * GET /api/movies/:id
 * Get a single movie's details
 */
router.get('/:id', idParamValidation, handleValidationErrors, get);

// ─── Admin Routes (JWT + admin role required) ───

/**
 * POST /api/movies
 * Create a new movie
 */
router.post(
  '/',
  verifyToken,
  authorize('admin'),
  createMovieValidation,
  handleValidationErrors,
  create
);

/**
 * PUT /api/movies/:id
 * Update a movie
 */
router.put(
  '/:id',
  verifyToken,
  authorize('admin'),
  idParamValidation,
  updateMovieValidation,
  handleValidationErrors,
  update
);

/**
 * DELETE /api/movies/:id
 * Soft-delete a movie (sets is_active = false)
 */
router.delete(
  '/:id',
  verifyToken,
  authorize('admin'),
  idParamValidation,
  handleValidationErrors,
  remove
);

export default router;
