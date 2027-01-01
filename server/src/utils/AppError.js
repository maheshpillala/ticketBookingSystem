/**
 * Custom application error class for structured error handling.
 * 
 * Extends the built-in Error class to include:
 * - HTTP status codes (400, 401, 403, 404, 409, 500, etc.)
 * - Operational vs programming error distinction
 * - Consistent error response format
 * 
 * Usage:
 *   throw new AppError('Email already exists', 409);
 *   throw new AppError('Not authorized', 403);
 */
class AppError extends Error {
  /**
   * @param {string} message - Human-readable error message
   * @param {number} statusCode - HTTP status code
   */
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith('4') ? 'fail' : 'error';
    this.isOperational = true; // Operational errors are expected (bad input, auth failure)

    Error.captureStackTrace(this, this.constructor);
  }
}

export default AppError;
