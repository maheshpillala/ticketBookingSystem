/**
 * Show Controller — HTTP Layer
 * 
 * Handles HTTP request/response for show-related endpoints.
 * 
 * Endpoints:
 *   GET    /api/movies/:id/shows?city_id=1&date=2026-09-25  → getShowsForMovie (public)
 *   GET    /api/shows/:id/seats                              → getSeatMap       (public)
 *   POST   /api/shows                                        → createShow       (admin)
 */

import {
  getShowsForMovie,
  getShowSeatMap,
  createShow,
} from '../services/showService.js';
import { sendSuccess } from '../utils/responseHelper.js';

/**
 * GET /api/movies/:id/shows?city_id=1&date=2026-09-25
 * 
 * Get all shows for a movie, optionally filtered by city and date.
 * Returns shows grouped by venue for easy frontend rendering.
 */
export const getShows = async (req, res, next) => {
  try {
    const { city_id, date } = req.query;

    const result = await getShowsForMovie(req.params.id, { city_id, date });

    sendSuccess(res, 200, 'Shows retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/shows/:id/seats
 * 
 * Get the seat map for a specific show.
 * Returns seats grouped by row with availability status.
 * This is the most frequently called endpoint — optimized for speed.
 */
export const getSeatMap = async (req, res, next) => {
  try {
    const result = await getShowSeatMap(req.params.id);

    sendSuccess(res, 200, 'Seat map retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/shows
 * 
 * Create a new show (admin only).
 * Automatically generates show_seats for every seat in the screen.
 * Request body: { movie_id, screen_id, show_time, price_regular, price_premium, price_vip }
 */
export const addShow = async (req, res, next) => {
  try {
    const show = await createShow(req.body);

    sendSuccess(res, 201, 'Show created successfully', { show });
  } catch (err) {
    next(err);
  }
};
