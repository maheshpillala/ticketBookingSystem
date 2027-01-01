/**
 * Auth Controller — HTTP Layer
 * 
 * Handles HTTP request/response for authentication endpoints.
 * Each function:
 * 1. Extracts data from req.body / req.user
 * 2. Calls the auth service (business logic)
 * 3. Formats and sends the HTTP response
 * 
 * Controllers should be THIN — all business logic lives in services.
 * This makes the code testable (services can be unit tested without HTTP).
 */

import {
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile,
  refreshAccessToken,
} from '../services/authService.js';
import { sendSuccess } from '../utils/responseHelper.js';

/**
 * POST /api/auth/register
 * 
 * Register a new user account.
 * Returns the user profile + JWT access token + refresh token.
 * 
 * Request body: { name, email, password, phone? }
 * Response: { user, accessToken, refreshToken }
 */
export const register = async (req, res, next) => {
  try {
    const { name, email, password, phone } = req.body;

    const result = await registerUser({ name, email, password, phone });

    sendSuccess(res, 201, 'User registered successfully', {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/login
 * 
 * Authenticate a user with email + password.
 * Returns JWT access token + refresh token.
 * 
 * Request body: { email, password }
 * Response: { user, accessToken, refreshToken }
 */
export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const result = await loginUser({ email, password });

    sendSuccess(res, 200, 'Login successful', {
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/auth/me
 * 
 * Get the currently authenticated user's profile.
 * Requires: verifyToken middleware (req.user is populated).
 * 
 * Response: { user }
 */
export const getMe = async (req, res, next) => {
  try {
    const user = await getUserProfile(req.user.id);

    sendSuccess(res, 200, 'Profile retrieved successfully', { user });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/auth/profile
 * 
 * Update the current user's profile (name, phone).
 * Requires: verifyToken middleware.
 * 
 * Request body: { name?, phone? }
 * Response: { user }
 */
export const updateProfile = async (req, res, next) => {
  try {
    const { name, phone } = req.body;

    const user = await updateUserProfile(req.user.id, { name, phone });

    sendSuccess(res, 200, 'Profile updated successfully', { user });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/auth/refresh
 * 
 * Exchange a refresh token for a new access token + refresh token pair.
 * Implements refresh token rotation for security.
 * 
 * Request body: { refreshToken }
 * Response: { accessToken, refreshToken }
 */
export const refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    const tokens = await refreshAccessToken(refreshToken);

    sendSuccess(res, 200, 'Token refreshed successfully', {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  } catch (err) {
    next(err);
  }
};
