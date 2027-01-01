/**
 * Show Routes — Route Definitions
 * 
 * Public routes:
 *   GET /api/shows/:id/seats                              → Seat map with availability
 * 
 * Admin routes:
 *   POST /api/shows                                        → Create a show
 * 
 * Note: GET /api/movies/:id/shows is mounted on movieShowRoutes
 *       and registered at /api/movies/:id/shows in app.js.
 *       We keep it separate because it's a sub-resource of movies.
 */

import { Router } from 'express';
import {
  getSeatMap,
  addShow,
} from '../controllers/showController.js';
import { verifyToken, authorize } from '../middleware/auth.js';
import {
  createShowValidation,
  idParamValidation,
  handleValidationErrors,
} from '../middleware/section3Validators.js';

const router = Router();

// ─── Public Routes ───

/**
 * GET /api/shows/:id/seats
 * Get the full seat map for a show (grouped by row, with status)
 */
router.get(
  '/:id/seats',
  idParamValidation,
  handleValidationErrors,
  getSeatMap
);

// ─── Admin Routes ───

/**
 * POST /api/shows
 * Create a new show (auto-generates show_seats)
 */
router.post(
  '/',
  verifyToken,
  authorize('admin'),
  createShowValidation,
  handleValidationErrors,
  addShow
);

export default router;
