/**
 * Input Validation Rules for Section 4 — Booking Flow
 *
 * Validation chains for all Section 4 endpoints:
 *   - lock-seats:  show_id (int), show_seat_ids (array of ints)
 *   - confirm:     booking_id (UUID), payment_method (string), idempotency_key (string)
 *   - cancel:      :id param (UUID)
 *   - my-bookings: page/limit query params
 *   - booking/:id: :id param (UUID)
 *
 * Uses express-validator with the same pattern as Section 2/3 validators.
 */

import { body, param, validationResult } from 'express-validator';
import { sendError } from '../utils/responseHelper.js';

/**
 * Middleware to check validation results.
 * Same as other sections — re-exported for convenience.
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

// ─── Lock Seats ───

/**
 * POST /api/bookings/lock-seats
 *
 * Body:
 *   { show_id: 1, show_seat_ids: [10, 11, 12] }
 */
export const lockSeatsValidation = [
  body('show_id')
    .notEmpty().withMessage('Show ID is required')
    .isInt({ min: 1 }).withMessage('Show ID must be a positive integer'),

  body('show_seat_ids')
    .notEmpty().withMessage('Seat IDs are required')
    .isArray({ min: 1, max: 10 }).withMessage('Must select 1-10 seats'),

  body('show_seat_ids.*')
    .isInt({ min: 1 }).withMessage('Each seat ID must be a positive integer'),
];

// ─── Confirm Booking ───

/**
 * POST /api/bookings/confirm
 *
 * Body:
 *   { booking_id: "uuid", payment_method: "credit_card", idempotency_key: "unique-key" }
 */
export const confirmBookingValidation = [
  body('booking_id')
    .notEmpty().withMessage('Booking ID is required')
    .isUUID().withMessage('Booking ID must be a valid UUID'),

  body('payment_method')
    .trim()
    .notEmpty().withMessage('Payment method is required')
    .isIn(['demo', 'credit_card', 'debit_card', 'upi', 'net_banking', 'wallet'])
    .withMessage('Payment method must be one of: demo, credit_card, debit_card, upi, net_banking, wallet'),

  body('idempotency_key')
    .trim()
    .notEmpty().withMessage('Idempotency key is required (prevents double-charge)')
    .isLength({ min: 8, max: 255 }).withMessage('Idempotency key must be 8-255 characters'),
];

// ─── Cancel Booking ───

/**
 * POST /api/bookings/cancel/:id
 *
 * Param: UUID booking ID
 */
export const cancelBookingValidation = [
  param('id')
    .isUUID().withMessage('Booking ID must be a valid UUID'),
];

// ─── Get Booking by ID ───

/**
 * GET /api/bookings/:id
 *
 * Param: UUID booking ID
 */
export const getBookingValidation = [
  param('id')
    .isUUID().withMessage('Booking ID must be a valid UUID'),
];
