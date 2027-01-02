// Keep paths relative to the versioned server so Swagger works on localhost.
const string = { type: 'string' },
  uuid = { type: 'string', format: 'uuid' },
  integer = { type: 'integer', minimum: 1 };
const paths = {};
function operation(path, method, summary, { body, auth = false, params = [] } = {}) {
  const parameters = [
    ...params,
    ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
      in: 'path',
      name,
      required: true,
      schema: path.includes('bookings') || path.includes('/dead/') ? uuid : integer,
    })),
  ];
  const success = {
    description: 'Successful response',
    content: {
      'application/json': {
        schema: { type: 'object', properties: { status: string, data: { type: 'object' } } },
      },
    },
  };
  (paths[path] ??= {})[method] = {
    summary,
    parameters,
    security: auth ? [{ bearer: [] }] : [],
    ...(body
      ? {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: Object.keys(body), properties: body },
              },
            },
          },
        }
      : {}),
    responses: {
      200: success,
      201: success,
      400: { description: 'Invalid input' },
      401: { description: 'Sign in again' },
      403: { description: 'Insufficient permissions' },
      409: { description: 'Seat or request conflict' },
      429: { description: 'Rate limit exceeded' },
      503: { description: 'Service unavailable' },
    },
  };
}
const credentials = {
  email: { type: 'string', format: 'email' },
  password: { type: 'string', format: 'password', minLength: 8 },
};
operation('/auth/register', 'post', 'Create a test account', {
  body: { name: string, ...credentials },
});
operation('/auth/login', 'post', 'Sign in', { body: credentials });
operation('/auth/refresh', 'post', 'Rotate refresh token', { body: { refreshToken: string } });
operation('/auth/me', 'get', 'Current user', { auth: true });
operation('/movies', 'get', 'Browse films');
operation('/cities', 'get', 'List cities');
operation('/venues', 'get', 'List venues');
operation('/movies/{id}/shows', 'get', 'Showtimes');
operation('/shows/{id}/seats', 'get', 'Seat map');
operation('/bookings/lock-seats', 'post', 'Hold one to ten seats', {
  auth: true,
  body: {
    show_id: integer,
    show_seat_ids: { type: 'array', minItems: 1, maxItems: 10, uniqueItems: true, items: integer },
  },
});
operation('/bookings/confirm', 'post', 'Confirm with simulated payment', {
  auth: true,
  body: {
    booking_id: uuid,
    payment_method: { enum: ['demo'] },
    idempotency_key: { type: 'string', minLength: 8, maxLength: 128 },
  },
});
operation('/bookings/my-bookings', 'get', 'History, newest first', {
  auth: true,
  params: [
    { in: 'query', name: 'limit', schema: integer },
    { in: 'query', name: 'cursor', schema: string },
  ],
});
operation('/bookings/{id}', 'get', 'Booking details', { auth: true });
operation('/bookings/cancel/{id}', 'post', 'Release or cancel', { auth: true });
operation('/admin/jobs/stats', 'get', 'Queue counts (admin)', { auth: true });
operation('/admin/jobs/dead', 'get', 'Notification dead letters (admin)', { auth: true });
operation('/admin/jobs/dead/{id}/replay', 'post', 'Replay a notification (admin)', { auth: true });
export default {
  openapi: '3.1.0',
  info: {
    title: 'Showtime API',
    version: '1.0.0',
    description: 'Local Docker sandbox. Use synthetic data only.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  },
  paths,
};
