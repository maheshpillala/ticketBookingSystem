/**
 * Global Error Handling Middleware
 *
 * This is the LAST middleware in the Express pipeline. Any error thrown
 * or passed via next(err) ends up here.
 *
 * Key design decisions:
 * - Operational errors (AppError) → send the actual message to the client
 * - Programming bugs → send generic "Internal server error" (don't leak internals)
 * - In development → include the stack trace for debugging
 * - In production → hide the stack trace
 *
 * Express identifies this as an error handler because it has 4 parameters.
 */

import AppError from '../utils/AppError.js';

/**
 * Handle specific PostgreSQL errors and convert to AppError
 */
const handleDBErrors = (err) => {
  // Unique constraint violation (e.g., duplicate email)
  if (err.code === '23505') {
    const detail = err.detail || '';
    // Extract the field name from PostgreSQL's error detail
    const match = detail.match(/Key \((\w+)\)/);
    const field = match ? match[1] : 'field';
    return new AppError(`A record with this ${field} already exists`, 409);
  }

  // Foreign key violation (e.g., referencing non-existent movie_id)
  if (err.code === '23503') {
    return new AppError('Referenced resource does not exist', 400);
  }

  // Not-null violation
  if (err.code === '23502') {
    return new AppError(`Missing required field: ${err.column}`, 400);
  }

  return err;
};

/**
 * Handle JWT-specific errors
 */
const handleJWTErrors = (err) => {
  if (err.name === 'JsonWebTokenError') {
    return new AppError('Invalid token. Please log in again.', 401);
  }
  if (err.name === 'TokenExpiredError') {
    return new AppError('Token expired. Please log in again.', 401);
  }
  return err;
};

/**
 * Global error handler middleware
 */

const errorHandler = (err, req, res, next) => {
  // Default values
  // A database deadline is transient. Avoid exposing SQL or credentials.
  if (['57014', '55P03', '40P01', '40001', 'ECONNREFUSED'].includes(err.code)) {
    return res
      .set('Retry-After', '2')
      .status(503)
      .json({ status: 'error', message: 'Service busy. Please retry shortly.' });
  }
  err.statusCode = err.statusCode || 500;
  err.status = err.status || 'error';

  // Transform known error types into AppError
  let error = { ...err, message: err.message, stack: err.stack };

  // PostgreSQL errors
  if (err.code && typeof err.code === 'string' && err.code.startsWith('23')) {
    error = handleDBErrors(err);
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    error = handleJWTErrors(err);
  }

  // Validation errors from express-validator
  if (err.type === 'validation') {
    error = new AppError(err.message, 400);
    error.errors = err.errors;
  }

  // Development: full error details
  if (process.env.NODE_ENV === 'development') {
    console.error('❌ Error:', error.message);
    console.error('   Stack:', err.stack);

    return res.status(error.statusCode || 500).json({
      status: error.status || 'error',
      message: error.message,
      errors: error.errors || undefined,
      stack: err.stack,
    });
  }

  // Production: hide internal details
  if (error.isOperational) {
    // Operational, trusted error → send message to client
    return res.status(error.statusCode).json({
      status: error.status,
      message: error.message,
      errors: error.errors || undefined,
    });
  }

  // Programming or unknown error → don't leak details
  console.error('Unexpected error', err.name, err.code);
  return res.status(500).json({
    status: 'error',
    message: 'Something went wrong. Please try again later.',
  });
};

export default errorHandler;
