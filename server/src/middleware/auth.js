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

    // Example: authHeader = "Bearer eyJhbGciOiJIUzI1NiIs..."
    console.log('🔐 [verifyToken] Step 1 — authHeader:', authHeader ? `${authHeader.substring(0, 30)}...` : 'undefined');

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      console.log('🔐 [verifyToken] ❌ No Bearer token found in Authorization header');
      return next(new AppError('Access denied. No token provided.', 401));
    }

    const token = authHeader.split(' ')[1];

    // Example: token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjIxNjcy..."
    console.log('🔐 [verifyToken] Step 2 — token (first 50 chars):', token.substring(0, 50) + '...');

    // 2. Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Example: decoded = { id: "216725b3-40ff-45a9-93e3-bbdba6dbae2f", email: "john@test.com", role: "user", iat: 1790614442, exp: 1790615342 }
    console.log('🔐 [verifyToken] Step 3 — decoded payload:', JSON.stringify(decoded, null, 2));
    console.log('🔐 [verifyToken]   → User ID:', decoded.id);
    console.log('🔐 [verifyToken]   → Email:', decoded.email);
    console.log('🔐 [verifyToken]   → Role:', decoded.role);
    console.log('🔐 [verifyToken]   → Issued at:', new Date(decoded.iat * 1000).toISOString());
    console.log('🔐 [verifyToken]   → Expires at:', new Date(decoded.exp * 1000).toISOString());

    // 3. Check if user still exists in DB (handles deleted accounts)
    const result = await query(
      'SELECT id, name, email, role FROM users WHERE id = $1',
      [decoded.id]
    );

    // Example: result.rows = [{ id: "216725b3-...", name: "John Doe", email: "john@test.com", role: "user" }]
    console.log('🔐 [verifyToken] Step 4 — DB lookup result:', result.rows.length > 0 ? JSON.stringify(result.rows[0]) : 'NO USER FOUND');

    if (result.rows.length === 0) {
      console.log('🔐 [verifyToken] ❌ User with ID', decoded.id, 'no longer exists in DB');
      return next(new AppError('User no longer exists.', 401));
    }

    // 4. Attach user to request object
    req.user = result.rows[0];

    // Example: req.user = { id: "216725b3-...", name: "John Doe", email: "john@test.com", role: "user" }
    console.log('🔐 [verifyToken] ✅ Authenticated! req.user set to:', JSON.stringify(req.user));

    next();
  } catch (err) {
    console.log('🔐 [verifyToken] ❌ Error caught:', err.name, '→', err.message);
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
  // Example: authorize('admin') → roles = ['admin']
  // Example: authorize('user', 'admin') → roles = ['user', 'admin']
  console.log('🛡️  [authorize] Middleware created for allowed roles:', JSON.stringify(roles));

  return (req, res, next) => {
    if (!req.user) {
      console.log('🛡️  [authorize] ❌ req.user is undefined — verifyToken did not run first');
      return next(new AppError('Authentication required.', 401));
    }

    // Example: req.user.role = "user", roles = ["admin"] → DENIED
    // Example: req.user.role = "admin", roles = ["admin"] → ALLOWED
    console.log('🛡️  [authorize] Checking: user role =', `"${req.user.role}"`, '| allowed roles =', JSON.stringify(roles), '| match =', roles.includes(req.user.role));

    if (!roles.includes(req.user.role)) {
      console.log('🛡️  [authorize] ❌ Access denied for role:', req.user.role);
      return next(
        new AppError(
          `Access denied. Role '${req.user.role}' is not authorized for this action. Required: ${roles.join(' or ')}.`,
          403
        )
      );
    }

    console.log('🛡️  [authorize] ✅ Role check passed for:', req.user.email, `(${req.user.role})`);
    next();
  };
};