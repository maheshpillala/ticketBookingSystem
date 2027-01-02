/**
 * Auth Service — Business Logic Layer
 *
 * Contains all authentication-related business logic, separated from
 * the HTTP layer (controller). This separation means:
 * - Controllers handle HTTP (req/res, status codes)
 * - Services handle business rules (hashing, token generation, DB queries)
 * - Services can be reused by other services, jobs, tests, etc.
 *
 * Token Strategy:
 * ┌─────────────────────────────────────────────────────────────┐
 * │  Access Token (short-lived, 15 min)                        │
 * │  - Sent in Authorization header: Bearer <token>            │
 * │  - Contains: { id, email, role }                           │
 * │  - Verified on every protected request                     │
 * │  - If expired → client uses refresh token to get a new one │
 * │                                                            │
 * │  Refresh Token (long-lived, 7 days)                        │
 * │  - Sent in response body (in prod: httpOnly cookie)        │
 * │  - Used ONLY to get a new access token                     │
 * │  - Stored in DB so it can be revoked (logout)              │
 * │  - On refresh → old refresh token invalidated (rotation)   │
 * └─────────────────────────────────────────────────────────────┘
 *
 * Why refresh token rotation?
 * If an attacker steals a refresh token and uses it, the real user's
 * next refresh attempt will fail (token already used). This signals
 * a compromise and both tokens can be revoked.
 */

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { query } from '../config/db.js';
import AppError from '../utils/AppError.js';

const SALT_ROUNDS = 12; // bcrypt salt rounds — 12 is a good balance of security vs speed

/**
 * Generate a JWT access token (short-lived)
 * @param {object} user - { id, email, role }
 * @returns {string} JWT token
 */
const generateAccessToken = (user) => {
  return jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  });
};

/**
 * Generate a JWT refresh token (long-lived)
 * @param {object} user - { id }
 * @returns {string} JWT token
 */
const generateRefreshToken = (user) => {
  return jwt.sign({ id: user.id, tokenId: crypto.randomUUID() }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  });
};

/**
 * Register a new user
 *
 * Flow:
 * 1. Check if email already exists → 409 Conflict
 * 2. Hash password with bcrypt (12 rounds)
 * 3. Insert user into DB
 * 4. Generate access + refresh tokens
 * 5. Return user data (without password_hash)
 *
 * @param {object} userData - { name, email, password, phone }
 * @returns {object} { user, accessToken, refreshToken }
 */
export const registerUser = async ({ name, email, password, phone }) => {
  // 1. Check for existing user
  const existingUser = await query('SELECT id FROM users WHERE email = $1', [email]);

  if (existingUser.rows.length > 0) {
    throw new AppError('An account with this email already exists.', 409);
  }

  // 2. Hash password
  //    bcrypt with 12 salt rounds takes ~250ms — slow enough to make brute-force
  //    infeasible but fast enough not to impact UX
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  // 3. Insert user
  const result = await query(
    `INSERT INTO users (name, email, password_hash, phone, role)
     VALUES ($1, $2, $3, $4, 'user')
     RETURNING id, name, email, phone, role, created_at`,
    [name, email, passwordHash, phone || null],
  );

  const user = result.rows[0];

  // 4. Generate tokens
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  return {
    user,
    accessToken,
    refreshToken,
  };
};

/**
 * Login an existing user
 *
 * Flow:
 * 1. Find user by email → 401 if not found
 * 2. Compare password with hash → 401 if wrong
 * 3. Generate access + refresh tokens
 * 4. Return user data
 *
 * Security note: We use the same error message for "user not found" and
 * "wrong password" to prevent email enumeration attacks.
 *
 * @param {object} credentials - { email, password }
 * @returns {object} { user, accessToken, refreshToken }
 */
export const loginUser = async ({ email, password }) => {
  // 1. Find user
  const result = await query(
    'SELECT id, name, email, password_hash, phone, role, created_at FROM users WHERE email = $1',
    [email],
  );

  if (result.rows.length === 0) {
    // Same message for both cases → prevents email enumeration
    throw new AppError('Invalid email or password.', 401);
  }

  const user = result.rows[0];

  // 2. Verify password
  const isPasswordValid = await bcrypt.compare(password, user.password_hash);

  if (!isPasswordValid) {
    throw new AppError('Invalid email or password.', 401);
  }

  // 3. Generate tokens
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  // 4. Remove password_hash from response
  const { password_hash, ...userWithoutPassword } = user;

  return {
    user: userWithoutPassword,
    accessToken,
    refreshToken,
  };
};

/**
 * Get user profile by ID
 *
 * @param {string} userId - UUID of the user
 * @returns {object} User profile (without password_hash)
 */
export const getUserProfile = async (userId) => {
  const result = await query(
    'SELECT id, name, email, phone, role, created_at, updated_at FROM users WHERE id = $1',
    [userId],
  );

  if (result.rows.length === 0) {
    throw new AppError('User not found.', 404);
  }

  return result.rows[0];
};

/**
 * Update user profile
 *
 * Only allows updating name and phone. Email and password changes
 * require separate, more secure flows (email verification, old password check).
 *
 * @param {string} userId - UUID of the user
 * @param {object} updates - { name?, phone? }
 * @returns {object} Updated user profile
 */
export const updateUserProfile = async (userId, { name, phone }) => {
  // Build dynamic UPDATE query — only update fields that were provided
  const fields = [];
  const values = [];
  let paramIndex = 1;

  if (name !== undefined) {
    fields.push(`name = $${paramIndex++}`);
    values.push(name);
  }
  if (phone !== undefined) {
    fields.push(`phone = $${paramIndex++}`);
    values.push(phone);
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update.', 400);
  }

  // Always update the updated_at timestamp
  fields.push(`updated_at = NOW()`);
  values.push(userId);

  const result = await query(
    `UPDATE users SET ${fields.join(', ')} WHERE id = $${paramIndex}
     RETURNING id, name, email, phone, role, created_at, updated_at`,
    values,
  );

  if (result.rows.length === 0) {
    throw new AppError('User not found.', 404);
  }

  return result.rows[0];
};

/**
 * Refresh access token using a refresh token
 *
 * Implements refresh token rotation:
 * 1. Verify the refresh token
 * 2. Check that the user still exists
 * 3. Issue a NEW access token + NEW refresh token
 * 4. Persist the old token ID until expiry
 *
 * This prevents replay attacks — each refresh token can only be used once.
 *
 * @param {string} refreshToken - The refresh JWT
 * @returns {object} { accessToken, refreshToken }
 */
export const refreshAccessToken = async (refreshToken) => {
  try {
    // 1. Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);

    // 2. Check user exists
    const result = await query('SELECT id, email, role FROM users WHERE id = $1', [decoded.id]);

    if (result.rows.length === 0) {
      throw new AppError('User not found.', 401);
    }

    const user = result.rows[0];

    // A UNIQUE insert is a single-use claim even across concurrent replicas.
    const claim = await query(
      'INSERT INTO used_refresh_tokens VALUES($1,to_timestamp($2)) ON CONFLICT DO NOTHING RETURNING token_id',
      [decoded.tokenId, decoded.exp],
    );
    if (!claim.rowCount) throw new AppError('Refresh token already used.', 401);
    // 3. Generate new token pair (rotation)
    const newAccessToken = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('Invalid or expired refresh token.', 401);
  }
};
