/**
 * Booking Controller — HTTP Layer (Section 4)
 *
 * Handles HTTP request/response for the booking flow endpoints.
 * All endpoints require authentication (verifyToken middleware).
 *
 * Endpoints:
 *   POST   /api/bookings/lock-seats   → lockSeats     (lock selected seats for 5 min)
 *   POST   /api/bookings/confirm      → confirmBooking (pay + confirm)
 *   POST   /api/bookings/cancel/:id   → cancelBooking  (cancel + release seats)
 *   GET    /api/bookings/my-bookings  → getMyBookings  (booking history)
 *   GET    /api/bookings/:id          → getBooking     (booking details)
 */

import {
  lockSeats,
  confirmBooking,
  cancelBooking,
  getUserBookings,
  getBookingDetails,
} from '../services/bookingService.js';
import { sendSuccess } from '../utils/responseHelper.js';

/**
 * POST /api/bookings/lock-seats
 *
 * Lock selected seats for 5 minutes. Creates a pending booking.
 *
 * Request body:
 *   { show_id: 1, show_seat_ids: [10, 11, 12] }
 *
 * Response:
 *   { booking: { id, status, total_amount, expires_at }, locked_seats: [...] }
 */
export const lockSeatsHandler = async (req, res, next) => {
  try {
    const { show_id, show_seat_ids } = req.body;

    const result = await lockSeats(req.user.id, show_id, show_seat_ids);

    sendSuccess(res, 201, 'Seats locked successfully. Complete payment within 5 minutes.', result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/bookings/confirm
 *
 * Confirm a booking by processing payment.
 * Uses idempotency keys to prevent double-charging.
 *
 * Request body:
 *   { booking_id: "uuid", payment_method: "credit_card", idempotency_key: "unique-key" }
 *
 * Response:
 *   { booking: { id, status, total_amount }, payment: { id, status, amount } }
 */
export const confirmBookingHandler = async (req, res, next) => {
  try {
    const { booking_id, payment_method, idempotency_key } = req.body;

    const result = await confirmBooking(
      req.user.id,
      booking_id,
      payment_method,
      idempotency_key
    );

    // If idempotent (duplicate request), return 200 instead of 201
    const statusCode = result.idempotent ? 200 : 200;

    sendSuccess(res, statusCode, result.message, result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/bookings/cancel/:id
 *
 * Cancel a pending or confirmed booking.
 * Releases locked/booked seats back to available.
 * If confirmed, initiates a refund.
 *
 * Response:
 *   { booking: { id, previous_status, new_status }, refund: {...} | null }
 */
export const cancelBookingHandler = async (req, res, next) => {
  try {
    const result = await cancelBooking(req.user.id, req.params.id);

    sendSuccess(res, 200, result.message, result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/bookings/my-bookings
 *
 * Get the authenticated user's booking history (paginated).
 *
 * Query params:
 *   ?page=1&limit=10
 *
 * Response:
 *   { bookings: [...], pagination: { page, limit, total, total_pages } }
 */
export const getMyBookingsHandler = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit) || 10));

    const result = await getUserBookings(req.user.id, { page, limit });

    sendSuccess(res, 200, 'Bookings retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/bookings/:id
 *
 * Get detailed information about a specific booking.
 * Includes movie, show, venue, seats, and payment history.
 *
 * Response:
 *   { booking, show, movie, seats, payments }
 */
export const getBookingHandler = async (req, res, next) => {
  try {
    const result = await getBookingDetails(req.user.id, req.params.id);

    sendSuccess(res, 200, 'Booking details retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};
