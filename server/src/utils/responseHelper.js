/**
 * Standardized API response helpers.
 * 
 * Every API response follows the same envelope format:
 * {
 *   status: 'success' | 'fail' | 'error',
 *   message: '...',
 *   data: { ... }
 * }
 * 
 * This consistency makes it easy for the frontend to parse responses
 * and simplifies debugging in logs.
 */

/**
 * Send a success response
 * @param {import('express').Response} res
 * @param {number} statusCode - HTTP status (200, 201, etc.)
 * @param {string} message - Human-readable success message
 * @param {object} data - Response payload
 */
export const sendSuccess = (res, statusCode, message, data = null) => {
  const response = {
    status: 'success',
    message,
  };
  if (data !== null) {
    response.data = data;
  }
  return res.status(statusCode).json(response);
};

/**
 * Send an error response
 * @param {import('express').Response} res
 * @param {number} statusCode - HTTP status (400, 401, 500, etc.)
 * @param {string} message - Human-readable error message
 * @param {object} errors - Optional validation errors array
 */
export const sendError = (res, statusCode, message, errors = null) => {
  const response = {
    status: 'fail',
    message,
  };
  if (errors !== null) {
    response.errors = errors;
  }
  return res.status(statusCode).json(response);
};
