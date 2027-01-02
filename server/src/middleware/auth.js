/**
 * JWT Authentication Middleware
 *
 * Two middleware functions:
 *
 * 1. verifyToken — Checks the Authorization header for a valid JWT.
 *    Extracts the user payload (id, email, role) and attaches it to req.user.
 *    If the token is missing/invalid/expired → 401 Unauthorized.
 *
 * 2. authorize(...roles) — Role-Based Access Control (RBAC).
 *    After verifyToken runs, this checks if req.user.role is in the allowed list.
 *    Example: authorize('admin') blocks regular users from admin-only endpoints.
 *
 * Token flow:
 *   Client sends:  Authorization: Bearer <access_token>
 *   verifyToken:   Decodes JWT → attaches { id, email, role } to req.user
 *   authorize:     Checks req.user.role against allowed roles
 */

import { requestActor } from '../config/observability.js';
import jwt from 'jsonwebtoken';
import AppError from '../utils/AppError.js';
import { query } from '../config/db.js';

/**
 * Verify JWT access token from Authorization header.
 * Attaches the decoded user to req.user.
 */
export const verifyToken = async (req, res, next) => {
  try {
    // 1. Extract token from header
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Access denied. No token provided.', 401));
    }

    const token = authHeader.split(' ')[1];

    // 2. Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // 3. Check if user still exists in DB (handles deleted accounts)
    const result = await query('SELECT id, name, email, role FROM users WHERE id = $1', [
      decoded.id,
    ]);

    if (result.rows.length === 0) {
      return next(new AppError('User no longer exists.', 401));
    }

    // 4. Attach user to request object
    req.user = result.rows[0];
    requestActor.getStore()?.set('id', req.user.id);

    next();
  } catch (err) {
    // Let the error handler deal with JWT-specific errors
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return next(err);
    }
    return next(new AppError('Authentication failed.', 401));
  }
};

/**
 * Role-Based Access Control (RBAC) middleware.
 * Must be used AFTER verifyToken.
 *
 * @param  {...string} roles - Allowed roles (e.g., 'admin', 'user')
 * @returns {Function} Express middleware
 *
 * Usage:
 *   router.post('/movies', verifyToken, authorize('admin'), createMovie);
 *   router.get('/profile', verifyToken, authorize('user', 'admin'), getProfile);
 */
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required.', 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access denied. Role '${req.user.role}' is not authorized for this action. Required: ${roles.join(' or ')}.`,
          403,
        ),
      );
    }

    next();
  };
};
