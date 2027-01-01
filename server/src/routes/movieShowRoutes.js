/**
 * Movie-Show Routes — Sub-resource Route
 * 
 * Handles the nested route: GET /api/movies/:id/shows
 * 
 * This is a sub-resource: shows belong to movies, so the route
 * is scoped under /api/movies/:movieId/shows.
 * 
 * We use { mergeParams: true } so the router can access :id
 * from the parent mount path.
 */

import { Router } from 'express';
import { getShows } from '../controllers/showController.js';
import {
  idParamValidation,
  handleValidationErrors,
} from '../middleware/section3Validators.js';

// mergeParams: true → inherits :id from parent route (/api/movies/:id/shows)
const router = Router({ mergeParams: true });

/**
 * GET /api/movies/:id/shows?city_id=1&date=2026-09-25
 * Get all shows for a movie, grouped by venue
 */
router.get(
  '/',
  idParamValidation,
  handleValidationErrors,
  getShows
);

export default router;
