/**
 * Auth Routes — Route Definitions
 * 
 * Maps HTTP methods + paths to controller functions.
 * Each route has three layers:
 * 
 * 1. Validation   — express-validator rules check the request body
 * 2. Validation   — handleValidationErrors sends 400 if rules fail
 * 3. Controller   — the actual handler (calls the service layer)
 * 
 * Protected routes also have:
 * 4. verifyToken   — checks JWT in Authorization header
 * 5. authorize()   — checks user role (RBAC)
 * 
 * Route pipeline example:
 *   POST /api/auth/register
 *   → registerValidation (check name, email, password)
 *   → handleValidationErrors (return 400 if invalid)
 *   → register controller (create user, return tokens)
 */

import { Router } from 'express';
import {
  register,
  login,
  getMe,
  updateProfile,
  refresh,
} from '../controllers/authController.js';
import { verifyToken, authorize } from '../middleware/auth.js';
import {
  registerValidation,
  loginValidation,
  updateProfileValidation,
  refreshTokenValidation,
  handleValidationErrors,
} from '../middleware/validators.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = Router();

// ─── Public Routes (no auth required) ───

/**
 * POST /api/auth/register
 * Register a new user
 * Rate limited: 10 requests per 15 minutes (prevent registration spam)
 */
router.post(
  '/register',
  authLimiter,
  registerValidation,
  handleValidationErrors,
  register
);

/**
 * POST /api/auth/login
 * Login with email + password
 * Rate limited: 10 requests per 15 minutes (prevent brute-force)
 */
router.post(
  '/login',
  authLimiter,
  loginValidation,
  handleValidationErrors,
  login
);

/**
 * POST /api/auth/refresh
 * Exchange refresh token for new token pair
 * Rate limited: same auth limiter
 */
router.post(
  '/refresh',
  authLimiter,
  refreshTokenValidation,
  handleValidationErrors,
  refresh
);

// ─── Protected Routes (JWT required) ───

/**
 * GET /api/auth/me
 * Get current user's profile
 * Requires: valid JWT access token
 */
router.get(
  '/me',
  verifyToken,
  authorize('user', 'admin'),
  getMe
);

/**
 * PUT /api/auth/profile
 * Update current user's profile (name, phone)
 * Requires: valid JWT access token
 */
router.put(
  '/profile',
  verifyToken,
  authorize('user', 'admin'),
  updateProfileValidation,
  handleValidationErrors,
  updateProfile
);

export default router;
