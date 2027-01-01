/**
 * Venue Routes — Route Definitions
 * 
 * Covers cities, venues, and screens.
 * 
 * Public routes:
 *   GET /api/cities                   → List all cities
 *   GET /api/venues?city_id=1         → List venues (optionally by city)
 *   GET /api/venues/:id/screens       → Get screens for a venue
 * 
 * Admin routes:
 *   POST /api/venues                  → Create a venue
 *   POST /api/venues/:id/screens      → Create a screen with auto-generated seats
 */

import { Router } from 'express';
import {
  getCities,
  getVenues,
  getScreens,
  addVenue,
  addScreen,
} from '../controllers/venueController.js';
import { verifyToken, authorize } from '../middleware/auth.js';
import {
  createVenueValidation,
  createScreenValidation,
  idParamValidation,
  handleValidationErrors,
} from '../middleware/section3Validators.js';

const router = Router();

// ─── Public Routes ───

/**
 * GET /api/cities
 * List all cities (for city selector dropdown)
 */
router.get('/cities', getCities);

/**
 * GET /api/venues?city_id=1
 * List venues, optionally filtered by city
 */
router.get('/', getVenues);

/**
 * GET /api/venues/:id/screens
 * Get all screens in a venue with seat breakdown
 */
router.get(
  '/:id/screens',
  idParamValidation,
  handleValidationErrors,
  getScreens
);

// ─── Admin Routes ───

/**
 * POST /api/venues
 * Create a new venue
 */
router.post(
  '/',
  verifyToken,
  authorize('admin'),
  createVenueValidation,
  handleValidationErrors,
  addVenue
);

/**
 * POST /api/venues/:id/screens
 * Create a screen with auto-generated seats
 */
router.post(
  '/:id/screens',
  verifyToken,
  authorize('admin'),
  idParamValidation,
  createScreenValidation,
  handleValidationErrors,
  addScreen
);

export default router;
