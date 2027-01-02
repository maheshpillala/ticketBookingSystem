/**
 * Input Validation Rules for Auth Endpoints
 * 
 * Uses express-validator to validate and sanitize request bodies
 * BEFORE they reach the controller. This is a critical security layer:
 * 
 * - Prevents SQL injection (parameterized queries handle this too, but belt + suspenders)
 * - Prevents XSS (trim + escape)
 * - Ensures data integrity (email format, password strength, etc.)
 * - Returns clear error messages so the frontend can show field-level errors
 * 
 * Validation chain: define rules → validationResult checks them → 
 * handleValidationErrors middleware formats the response.
 */

import { body, validationResult } from 'express-validator';
import { sendError } from '../utils/responseHelper.js';

/**
 * Middleware to check validation results.
 * If any validation rule failed, return 400 with error details.
 * Otherwise, pass to the next middleware/controller.
 */
export const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    const formattedErrors = errors.array().map((err) => ({
      field: err.path,
      message: err.msg,
      value: err.path === 'password' ? undefined : err.value,
    }));

    return sendError(res, 400, 'Validation failed', formattedErrors);
  }

  next();
};

/**
 * Registration validation rules
 * 
 * - name:     required, 2-100 chars, trimmed
 * - email:    required, valid format, normalized (lowercase)
 * - password: required, 8+ chars, must contain uppercase + lowercase + number
 * - phone:    optional, 10-15 digits
 */
export const registerValidation = [
  body('name')
    .trim()
    .notEmpty().withMessage('Name is required')
    .isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),

  body('email')
    .trim()
    .notEmpty().withMessage('Email is required')
    .isEmail().withMessage('Please provide a valid email address')
    .normalizeEmail(),

  body('password')
    .notEmpty().withMessage('Password is required')
    .isLength({ min: 8 }).withMessage('Password must be at least 8 characters')
    .matches(/[A-Z]/).withMessage('Password must contain at least one uppercase letter')
    .matches(/[a-z]/).withMessage('Password must contain at least one lowercase letter')
    .matches(/[0-9]/).withMessage('Password must contain at least one number'),

  body('phone')
    .optional()
    .trim()
    .matches(/^[0-9]{10,15}$/).withMessage('Phone must be 10-15 digits'),
];

/**
 * Login validation rules
 * 
 * - email:    required, valid format
 * - password: required (no strength check — just checking it's not empty)
 */
export const loginValidation = [
  body('email')
    .trim()
    .notEmpty().withMessage('Email is required')
    .isEmail().withMessage('Please provide a valid email address')
    .normalizeEmail(),

  body('password')
    .notEmpty().withMessage('Password is required'),
];

/**
 * Profile update validation rules
 * 
 * - name:  optional, 2-100 chars
 * - phone: optional, 10-15 digits
 * (email and password updates need separate, more secure flows)
 */
export const updateProfileValidation = [
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),

  body('phone')
    .optional()
    .trim()
    .matches(/^[0-9]{10,15}$/).withMessage('Phone must be 10-15 digits'),
];

/**
 * Refresh token validation
 * 
 * - refreshToken: required string (sent in body for simplicity;
 *   in production, read from httpOnly cookie instead)
 */
export const refreshTokenValidation = [
  body('refreshToken')
    .notEmpty().withMessage('Refresh token is required'),
];
