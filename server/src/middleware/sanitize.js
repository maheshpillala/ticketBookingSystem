/**
 * middleware/sanitize.js — Section 7: Input Sanitisation
 *
 * PURPOSE
 * -------
 * Prevent two common injection attacks:
 *
 *   1. XSS (Cross-Site Scripting)
 *      Attack:  User submits <script>alert(1)</script> as a movie title.
 *               If stored and later rendered by React without escaping, the
 *               script runs in other users' browsers.
 *      Defence: Strip/encode all HTML tags from string fields.
 *
 *   2. NoSQL injection (MongoDB-style operators)
 *      Attack:  { "email": { "$gt": "" } }  — bypasses equality check in ORMs
 *               that don't sanitise request body keys.
 *      Defence: Remove keys that start with $ or contain . from request objects.
 *               (PostgreSQL uses parameterised queries so true SQL injection is
 *               already prevented by pg driver — this is belt-and-suspenders.)
 *
 * WHAT THIS DOES NOT REPLACE
 * --------------------------
 *   • express-validator rules (Section 2/3/4) — still validate SHAPE and TYPE
 *   • Parameterised SQL queries               — prevent SQL injection at driver level
 *   • Helmet                                  — sets HTTP security headers
 *   • CORS whitelist                          — prevents cross-origin reads
 *
 * This middleware sits AFTER body parsing and BEFORE routes.
 */

// ── Recursive helpers ─────────────────────────────────────────────────────────

/**
 * Escape HTML special characters from a string.
 * Converts < > & " ' into their HTML entity equivalents.
 * React escapes on render too, but sanitising at the server edge ensures
 * the data stored in PostgreSQL is already clean.
 *
 * @param {string} str
 * @returns {string}
 */
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

/**
 * Recursively sanitise all string values in an object.
 * Also removes keys starting with '$' (NoSQL operator injection prevention).
 *
 * @param {*} data — any value (string, object, array, number, …)
 * @returns {*}   — sanitised copy
 */
function sanitiseDeep(data) {
  if (typeof data === 'string') {
    return escapeHtml(data.trim());
  }

  if (Array.isArray(data)) {
    return data.map(sanitiseDeep);
  }

  if (data !== null && typeof data === 'object') {
    const clean = {};
    for (const [key, value] of Object.entries(data)) {
      // Drop keys that look like MongoDB/NoSQL operators: $gt, $ne, $where …
      if (key.startsWith('$') || key.includes('.')) {
        continue;
      }
      clean[key] = sanitiseDeep(value);
    }
    return clean;
  }

  // Numbers, booleans, null, undefined — pass through unchanged
  return data;
}

// ── Middleware ────────────────────────────────────────────────────────────────

/**
 * sanitizeBody — Express middleware
 *
 * Sanitises req.body and req.query in-place before route handlers run.
 * Only processes parsed JSON bodies (typeof object). Does nothing if the
 * body is empty or already a primitive.
 */
export function sanitizeBody(req, res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitiseDeep(req.body);
  }

  if (req.query && typeof req.query === 'object') {
    req.query = sanitiseDeep(req.query);
  }

  next();
}
