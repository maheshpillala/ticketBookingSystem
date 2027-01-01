/**
 * Input Validation Rules for Section 3 — Movies, Venues, Shows
 * 
 * Validation chains for all Section 3 endpoints.
 * Uses express-validator with the same pattern as Section 2 validators.
 * 
 * Reuses handleValidationErrors from Section 2 but also exports
 * it here for convenience (single import in route files).
 */

import { body, param, validationResult } from 'express-validator';
import { sendError } from '../utils/responseHelper.js';

/**
 * Middleware to check validation results.
 * Same as Section 2 — re-exported for convenience.
 */
export const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    const formattedErrors = errors.array().map((err) => ({
      field: err.path,
      message: err.msg,
      value: err.value,
    }));

    return sendError(res, 400, 'Validation failed', formattedErrors);
  }

  next();
};

// ─── Common ───

/**
 * Validate :id route parameter
 * Ensures it's a positive integer (for SERIAL primary keys)
 */
export const idParamValidation = [
  param('id')
    .isInt({ min: 1 }).withMessage('ID must be a positive integer'),
];

// ─── Movie Validations ───

/**
 * POST /api/movies — Create movie
 * 
 * Required: title, duration_minutes, genre, language
 * Optional: description, rating, poster_url, release_date
 */
export const createMovieValidation = [
  body('title')
    .trim()
    .notEmpty().withMessage('Title is required')
    .isLength({ min: 1, max: 300 }).withMessage('Title must be 1-300 characters'),

  body('description')
    .optional()
    .trim()
    .isLength({ max: 5000 }).withMessage('Description must be under 5000 characters'),

  body('duration_minutes')
    .notEmpty().withMessage('Duration is required')
    .isInt({ min: 1, max: 600 }).withMessage('Duration must be 1-600 minutes'),

  body('genre')
    .trim()
    .notEmpty().withMessage('Genre is required')
    .isLength({ max: 100 }).withMessage('Genre must be under 100 characters'),

  body('language')
    .trim()
    .notEmpty().withMessage('Language is required')
    .isLength({ max: 50 }).withMessage('Language must be under 50 characters'),

  body('rating')
    .optional()
    .trim()
    .isIn(['U', 'UA', 'A', 'R', 'PG-13', 'PG', 'G']).withMessage('Rating must be one of: U, UA, A, R, PG-13, PG, G'),

  body('poster_url')
    .optional()
    .trim()
    .isURL().withMessage('Poster URL must be a valid URL'),

  body('release_date')
    .optional()
    .isISO8601().withMessage('Release date must be a valid date (YYYY-MM-DD)'),
];

/**
 * PUT /api/movies/:id — Update movie
 * 
 * All fields optional (dynamic update), but if provided must be valid.
 */
export const updateMovieValidation = [
  body('title')
    .optional()
    .trim()
    .isLength({ min: 1, max: 300 }).withMessage('Title must be 1-300 characters'),

  body('description')
    .optional()
    .trim()
    .isLength({ max: 5000 }).withMessage('Description must be under 5000 characters'),

  body('duration_minutes')
    .optional()
    .isInt({ min: 1, max: 600 }).withMessage('Duration must be 1-600 minutes'),

  body('genre')
    .optional()
    .trim()
    .isLength({ max: 100 }).withMessage('Genre must be under 100 characters'),

  body('language')
    .optional()
    .trim()
    .isLength({ max: 50 }).withMessage('Language must be under 50 characters'),

  body('rating')
    .optional()
    .trim()
    .isIn(['U', 'UA', 'A', 'R', 'PG-13', 'PG', 'G']).withMessage('Rating must be one of: U, UA, A, R, PG-13, PG, G'),

  body('poster_url')
    .optional()
    .trim()
    .isURL().withMessage('Poster URL must be a valid URL'),

  body('release_date')
    .optional()
    .isISO8601().withMessage('Release date must be a valid date (YYYY-MM-DD)'),

  body('is_active')
    .optional()
    .isBoolean().withMessage('is_active must be a boolean'),
];

// ─── Venue Validations ───

/**
 * POST /api/venues — Create venue
 */
export const createVenueValidation = [
  body('name')
    .trim()
    .notEmpty().withMessage('Venue name is required')
    .isLength({ min: 1, max: 200 }).withMessage('Venue name must be 1-200 characters'),

  body('city_id')
    .notEmpty().withMessage('City ID is required')
    .isInt({ min: 1 }).withMessage('City ID must be a positive integer'),

  body('address')
    .optional()
    .trim()
    .isLength({ max: 500 }).withMessage('Address must be under 500 characters'),

  body('total_screens')
    .optional()
    .isInt({ min: 1, max: 50 }).withMessage('Total screens must be 1-50'),
];

/**
 * POST /api/venues/:id/screens — Create screen
 */
export const createScreenValidation = [
  body('name')
    .trim()
    .notEmpty().withMessage('Screen name is required')
    .isLength({ min: 1, max: 50 }).withMessage('Screen name must be 1-50 characters'),

  body('total_seats')
    .notEmpty().withMessage('Total seats is required')
    .isInt({ min: 1, max: 500 }).withMessage('Total seats must be 1-500'),

  body('seats_per_row')
    .optional()
    .isInt({ min: 1, max: 30 }).withMessage('Seats per row must be 1-30'),
];

// ─── Show Validations ───

/**
 * POST /api/shows — Create show
 */
export const createShowValidation = [
  body('movie_id')
    .notEmpty().withMessage('Movie ID is required')
    .isInt({ min: 1 }).withMessage('Movie ID must be a positive integer'),

  body('screen_id')
    .notEmpty().withMessage('Screen ID is required')
    .isInt({ min: 1 }).withMessage('Screen ID must be a positive integer'),

  body('show_time')
    .notEmpty().withMessage('Show time is required')
    .isISO8601().withMessage('Show time must be a valid ISO 8601 datetime'),

  body('price_regular')
    .notEmpty().withMessage('Regular price is required')
    .isFloat({ min: 0 }).withMessage('Regular price must be a non-negative number'),

  body('price_premium')
    .notEmpty().withMessage('Premium price is required')
    .isFloat({ min: 0 }).withMessage('Premium price must be a non-negative number'),

  body('price_vip')
    .notEmpty().withMessage('VIP price is required')
    .isFloat({ min: 0 }).withMessage('VIP price must be a non-negative number'),
];
