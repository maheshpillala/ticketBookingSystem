/**
 * Booking Routes — Route Definitions (Section 4)
 *
 * ALL routes require authentication (verifyToken).
 *
 * Routes:
 *   POST   /api/bookings/lock-seats   → Lock selected seats (5 min TTL)
 *   POST   /api/bookings/confirm      → Confirm booking after payment
 *   POST   /api/bookings/cancel/:id   → Cancel a booking
 *   GET    /api/bookings/my-bookings  → User's booking history (paginated)
 *   GET    /api/bookings/:id          → Booking details with seats + payments
 *
 * Note: The routes are ordered so that static paths (lock-seats, confirm,
 *       my-bookings) come before dynamic params (:id) to avoid conflicts.
 */

import { Router } from 'express';
import {
  lockSeatsHandler,
  confirmBookingHandler,
  cancelBookingHandler,
  getMyBookingsHandler,
  getBookingHandler,
} from '../controllers/bookingController.js';
import { verifyToken } from '../middleware/auth.js';
import {
  lockSeatsValidation,
  confirmBookingValidation,
  cancelBookingValidation,
  getBookingValidation,
  handleValidationErrors,
} from '../middleware/section4Validators.js';

import { bookingLimiter } from '../middleware/rateLimiter.js';
import { idempotencyMiddleware } from '../middleware/idempotency.js';
const router = Router();

// ─── All booking routes require authentication ───

/**
 * POST /api/bookings/lock-seats
 * Lock selected seats for 5 minutes, create pending booking
 * Body: { show_id: 1, show_seat_ids: [10, 11, 12] }
 */
router.post(
  '/lock-seats',
  verifyToken,
  bookingLimiter,
  lockSeatsValidation,
  handleValidationErrors,
  lockSeatsHandler,
);

/**
 * POST /api/bookings/confirm
 * Confirm booking with payment (idempotent via idempotency_key)
 * Body: { booking_id: "uuid", payment_method: "demo", idempotency_key: "unique-key" }
 */
router.post(
  '/confirm',
  verifyToken,
  bookingLimiter,
  (req, res, next) => {
    req.body ??= {};
    req.body.idempotency_key ??= req.get('Idempotency-Key');
    next();
  },
  confirmBookingValidation,
  handleValidationErrors,
  idempotencyMiddleware,
  confirmBookingHandler,
);

/**
 * GET /api/bookings/my-bookings
 * Get authenticated user's booking history (paginated)
 * Query: ?limit=10&cursor=... (page numbers remain a legacy option)
 */
router.get('/my-bookings', verifyToken, bookingLimiter, getMyBookingsHandler);

/**
 * POST /api/bookings/cancel/:id
 * Cancel a pending or confirmed booking
 */
router.post(
  '/cancel/:id',
  verifyToken,
  bookingLimiter,
  cancelBookingValidation,
  handleValidationErrors,
  cancelBookingHandler,
);

/**
 * GET /api/bookings/:id
 * Get detailed information about a specific booking
 */
router.get(
  '/:id',
  verifyToken,
  bookingLimiter,
  getBookingValidation,
  handleValidationErrors,
  getBookingHandler,
);

export default router;
