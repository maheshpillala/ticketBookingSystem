/**
 * Venue Controller — HTTP Layer
 * 
 * Handles HTTP request/response for city, venue, and screen endpoints.
 * 
 * Endpoints:
 *   GET    /api/cities                  → listCities     (public)
 *   GET    /api/venues?city_id=1        → listVenues     (public)
 *   GET    /api/venues/:id/screens      → getScreens     (public)
 *   POST   /api/venues                  → createVenue    (admin)
 *   POST   /api/venues/:id/screens      → createScreen   (admin)
 */

import {
  listCities,
  listVenues,
  getVenueScreens,
  createVenue,
  createScreen,
} from '../services/venueService.js';
import { sendSuccess } from '../utils/responseHelper.js';

/**
 * GET /api/cities
 * 
 * List all cities for the city selector dropdown.
 */
export const getCities = async (req, res, next) => {
  try {
    const result = await listCities();

    sendSuccess(res, 200, 'Cities retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/venues?city_id=1
 * 
 * List venues, optionally filtered by city.
 */
export const getVenues = async (req, res, next) => {
  try {
    const { city_id } = req.query;

    const result = await listVenues({ city_id });

    sendSuccess(res, 200, 'Venues retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/venues/:id/screens
 * 
 * Get all screens in a venue with seat type breakdown.
 */
export const getScreens = async (req, res, next) => {
  try {
    const result = await getVenueScreens(req.params.id);

    sendSuccess(res, 200, 'Screens retrieved successfully', result);
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/venues
 * 
 * Create a new venue (admin only).
 * Request body: { name, city_id, address?, total_screens? }
 */
export const addVenue = async (req, res, next) => {
  try {
    const venue = await createVenue(req.body);

    sendSuccess(res, 201, 'Venue created successfully', { venue });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/venues/:id/screens
 * 
 * Create a screen with auto-generated seats (admin only).
 * Request body: { name, total_seats, seats_per_row? }
 */
export const addScreen = async (req, res, next) => {
  try {
    const screen = await createScreen({
      venue_id: req.params.id,
      ...req.body,
    });

    sendSuccess(res, 201, 'Screen created with seats', { screen });
  } catch (err) {
    next(err);
  }
};
